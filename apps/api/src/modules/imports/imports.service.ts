import { randomUUID } from 'node:crypto';
import type {
  AiImportSource,
  ImportBlocksResult,
  PageImportsResponse,
  ListPageImportsQuery,
  ImportSourceType,
  ChatTurnDto,
  ImportPreview,
  ImportTranscript
} from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, toBlockDto, type BlockLean } from '../blocks/blocks.model.js';
import { generateOrderKeyBetween, OrderKeyExhaustedError } from '../blocks/fractionalOrder.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import {
  ImportRecordModel,
  toImportRecordDto,
  type ImportRecordLean
} from './imports.model.js';
import { parseAiChatToBlocks, parseAiChatTurns } from './parsers/aiChat.parser.js';
import { parseMarkdownToBlocks, type ParsedBlockDraft } from './parsers/markdown.parser.js';
import { assertSafeObjectStructure, sanitizeFileName, sanitizeImportedText } from './parsers/sanitize.js';

export const MAX_IMPORT_BLOCKS_PER_REQUEST = 500;
export const MAX_BLOCKS_PER_PAGE = 5000;
export const MAX_TRANSCRIPT_CHARS = 200_000;
const PREVIEW_CHARS = 500;

function boundTranscript(turns: ChatTurnDto[] = []) {
  const kept: ChatTurnDto[] = [];
  let used = 0;
  let truncated = false;
  for (const turn of turns) {
    const text = sanitizeImportedText(turn.text, MAX_TRANSCRIPT_CHARS - used);
    used += text.length;
    truncated ||= turn.text.length > MAX_TRANSCRIPT_CHARS - used + text.length;
    if (!text) break;
    kept.push({ role: turn.role, text });
  }
  return { turns: kept, turnCount: kept.length, transcriptTruncated: truncated || kept.length < turns.length };
}

export async function previewAiChatImport(
  pageId: string,
  userId: string,
  payload: unknown,
  sourceType?: AiImportSource
): Promise<ImportPreview> {
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });
  assertSafeObjectStructure(payload);
  const parsed = parseAiChatTurns(payload, sourceType);
  return {
    sourceType: parsed.sourceType,
    turns: parsed.turns.map(turn => ({ role: turn.role, text: turn.text.slice(0, PREVIEW_CHARS), conversation: turn.conversation })),
    conversations: parsed.conversations
  };
}

export async function getImportTranscript(pageId: string, recordId: string, userId: string): Promise<ImportTranscript> {
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'not_found'
  });
  const record = await ImportRecordModel.findOne({ _id: recordId, pageId: page._id, workspaceId: page.workspaceId })
    .select('+turns')
    .lean<{ turns?: ChatTurnDto[]; transcriptTruncated?: boolean }>();
  if (!record?.turns?.length) throw new AppError('No original transcript is stored for this import', 404, 'TRANSCRIPT_NOT_FOUND');
  return {
    turns: record.turns.map(({ role, text }) => ({ role, text })),
    truncated: Boolean(record.transcriptTruncated)
  };
}

export async function listPageImportRecords(pageId: string, userId: string, query: ListPageImportsQuery): Promise<PageImportsResponse> {
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'not_found'
  });
  const filter = { pageId: page._id, workspaceId: page.workspaceId };
  const [total, records] = await Promise.all([
    ImportRecordModel.countDocuments(filter).exec(),
    ImportRecordModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<ImportRecordLean[]>()
      .exec()
  ]);
  return {
    items: records.map(toImportRecordDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      hasMore: query.page * query.limit < total
    }
  };
}

export async function persistImportedDrafts(options: {
  pageId: string;
  userId: string;
  sourceType: ImportSourceType;
  fileName: string;
  drafts: ParsedBlockDraft[];
  turns?: ChatTurnDto[];
}): Promise<ImportBlocksResult> {
  if (options.drafts.length === 0) {
    throw new AppError('Import content did not produce any blocks', 400, 'INVALID_IMPORT_FORMAT');
  }

  if (options.drafts.length > MAX_IMPORT_BLOCKS_PER_REQUEST) {
    throw new AppError(
      `Import exceeds maximum of ${MAX_IMPORT_BLOCKS_PER_REQUEST} blocks per request`,
      400,
      'IMPORT_LIMIT_EXCEEDED'
    );
  }

  const { page } = await assertPageAccess(
    options.pageId,
    options.userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT,
    {
      requireActiveWorkspace: true,
      deletedPageBehavior: 'bad_request'
    }
  );

  const existingBlocks = await BlockModel.find({
    pageId: options.pageId,
    workspaceId: page.workspaceId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  if (existingBlocks.length + options.drafts.length > MAX_BLOCKS_PER_PAGE) {
    throw new AppError(
      `Page block limit of ${MAX_BLOCKS_PER_PAGE} blocks exceeded`,
      400,
      'IMPORT_LIMIT_EXCEEDED'
    );
  }

  let prevOrderKey: string | null =
    existingBlocks.length > 0 ? existingBlocks[existingBlocks.length - 1].orderKey : null;

  const docsToInsert = options.drafts.map((draft) => {
    let orderKey: string;
    try {
      orderKey = generateOrderKeyBetween(prevOrderKey, null);
    } catch (error) {
      if (error instanceof OrderKeyExhaustedError) {
        throw new AppError(error.message, 409, 'ORDER_KEY_EXHAUSTED');
      }
      throw error;
    }
    prevOrderKey = orderKey;

    return {
      _id: randomUUID(),
      pageId: page._id,
      workspaceId: page.workspaceId,
      type: draft.type,
      content: draft.type === 'divider' ? '' : draft.content,
      properties: draft.properties ?? {},
      orderKey,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: options.userId,
      updatedBy: options.userId
    };
  });

  const inserted = await BlockModel.insertMany(docsToInsert);
  const blockDtos = inserted.map((doc) => toBlockDto(doc.toObject() as BlockLean));

  const recordDoc = await ImportRecordModel.create({
    pageId: page._id,
    workspaceId: page.workspaceId,
    sourceType: options.sourceType,
    originalFileName: sanitizeFileName(
      options.fileName,
      options.sourceType === 'markdown' ? 'import.md' : `${options.sourceType}-export.json`
    ),
    blocksCreated: blockDtos.length,
    importedBy: options.userId,
    ...boundTranscript(options.turns)
  });

  const broadcaster = getRealtimeBroadcaster();
  for (const block of blockDtos) {
    broadcaster.emitBlockApplied({
      pageId: options.pageId,
      opId: `import:${randomUUID()}`,
      block,
      appliedVersion: block.version,
      actorId: options.userId,
      opType: 'insert'
    });
  }

  return {
    importRecord: toImportRecordDto(recordDoc.toObject() as ImportRecordLean),
    blocks: blockDtos,
    blocksCreated: blockDtos.length
  };
}

export async function importMarkdownIntoPage(
  pageId: string,
  userId: string,
  markdownContent: string,
  fileName?: string
): Promise<ImportBlocksResult> {
  const drafts = parseMarkdownToBlocks(markdownContent);
  return persistImportedDrafts({
    pageId,
    userId,
    sourceType: 'markdown',
    fileName: fileName ?? 'import.md',
    drafts
  });
}

export async function importAiChatIntoPage(
  pageId: string,
  userId: string,
  payload: unknown,
  options?: { sourceType?: AiImportSource; fileName?: string; selectedTurns?: number[] }
): Promise<ImportBlocksResult> {
  assertSafeObjectStructure(payload);
  const { sourceType, blocks, turns } = parseAiChatToBlocks(payload, options?.sourceType, options?.selectedTurns);
  return persistImportedDrafts({
    pageId,
    userId,
    sourceType,
    fileName: options?.fileName ?? `${sourceType}-export.json`,
    drafts: blocks,
    turns
  });
}
