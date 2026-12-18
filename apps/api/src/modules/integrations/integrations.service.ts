import { createHash, randomUUID } from 'node:crypto';
import mongoose, { type Types } from 'mongoose';
import type {
  Block,
  ChatImportRequest,
  ChatImportResult,
  ChatIntegrationRecord,
  ChatMessage
} from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, toBlockDto, type BlockLean } from '../blocks/blocks.model.js';
import { generateOrderKeyBetween, OrderKeyExhaustedError } from '../blocks/fractionalOrder.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { WorkspaceMembershipModel, WorkspaceModel, type WorkspaceMembershipLean } from '../workspaces/workspaces.model.js';
import { PageModel, toPageDto, type PageLean } from '../pages/pages.model.js';
import { createPage } from '../pages/pages.service.js';
import {
  ChatImportRecordModel,
  toChatIntegrationRecordDto,
  type ChatIntegrationRecordLean
} from './chatImportRecord.model.js';
import { parseMarkdownToBlocks, type ParsedBlockDraft } from '../imports/parsers/markdown.parser.js';
import { sanitizeImportedText } from '../imports/parsers/sanitize.js';

export const MAX_IMPORT_BLOCKS_PER_REQUEST = 500;
export const MAX_BLOCKS_PER_PAGE = 5000;

const EDIT_ROLES = new Set(['owner', 'admin', 'member']);

function computePayloadHash(messages: ChatMessage[]): string {
  const canonical = messages
    .map((m) => `${m.id}|${m.role}|${m.markdown}`)
    .join('\n');
  return createHash('sha256').update(canonical).digest('hex');
}

function messageToBlocks(message: ChatMessage): ParsedBlockDraft[] {
  const blocks: ParsedBlockDraft[] = [];

  if (message.role === 'user') {
    const sanitized = sanitizeImportedText(message.markdown);
    if (sanitized.length > 0) {
      blocks.push({
        type: 'callout',
        content: sanitized,
        properties: { calloutType: 'info' }
      });
    }
  } else {
    blocks.push(...parseMarkdownToBlocks(message.markdown));
  }

  return blocks;
}

async function findDefaultWorkspace(userId: string): Promise<{
  workspaceId: string;
  workspaceName: string;
}> {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new AppError('Invalid user ID', 400, 'VALIDATION_ERROR');
  }

  const memberships = await WorkspaceMembershipModel.find({ userId })
    .lean<WorkspaceMembershipLean[]>()
    .exec();

  const editableMemberships = memberships.filter((m) => EDIT_ROLES.has(m.role));
  if (editableMemberships.length === 0) {
    throw new AppError(
      'You do not have edit access to any workspace',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  const workspaceIds = editableMemberships.map((m) => m.workspaceId);
  const workspaces = await WorkspaceModel.find({
    _id: { $in: workspaceIds },
    isArchived: false
  })
    .sort({ updatedAt: -1 })
    .lean<{ _id: Types.ObjectId; name: string }[]>()
    .exec();

  if (workspaces.length === 0) {
    throw new AppError(
      'You do not have an active workspace to import into',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  const workspace = workspaces[0];
  return {
    workspaceId: String(workspace._id),
    workspaceName: workspace.name
  };
}

async function appendBlocksToPage(
  pageId: string,
  workspaceId: string,
  userId: string,
  blocks: ParsedBlockDraft[]
): Promise<Block[]> {
  const existingBlocks = await BlockModel.find({
    pageId,
    workspaceId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  let prevOrderKey: string | null =
    existingBlocks.length > 0 ? existingBlocks[existingBlocks.length - 1].orderKey : null;

  const docsToInsert = blocks.map((draft) => {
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
      pageId,
      workspaceId,
      type: draft.type,
      content: draft.type === 'divider' ? '' : draft.content,
      properties: draft.properties ?? {},
      orderKey,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: userId,
      updatedBy: userId
    };
  });

  const inserted = await BlockModel.insertMany(docsToInsert);
  return inserted.map((doc) => toBlockDto(doc.toObject() as BlockLean));
}

export async function importChatIntoWorkspace(
  userId: string,
  input: ChatImportRequest
): Promise<ChatImportResult> {
  const payloadHash = computePayloadHash(input.messages);
  const now = new Date();

  // Idempotency lookup: same user + source + external chat id.
  const existingRecord = await ChatImportRecordModel.findOne({
    userId,
    source: input.source,
    externalChatId: input.externalChatId
  })
    .lean<ChatIntegrationRecordLean>()
    .exec();

  // Exact replay: same payload already imported. Return cached result without changes.
  if (existingRecord && existingRecord.payloadHash === payloadHash) {
    const page = await PageModel.findById(existingRecord.pageId)
      .lean<PageLean>()
      .exec();
    if (!page) {
      throw new AppError('Imported page no longer exists', 404, 'PAGE_NOT_FOUND');
    }
    const blocks = await BlockModel.find({
      pageId: existingRecord.pageId,
      workspaceId: existingRecord.workspaceId,
      isDeleted: false
    })
      .sort({ orderKey: 1, _id: 1 })
      .lean<BlockLean[]>()
      .exec();

    return {
      page: {
        id: String(page._id),
        workspaceId: String(page.workspaceId),
        title: page.title
      },
      importRecord: {
        id: String(existingRecord._id),
        externalChatId: existingRecord.externalChatId,
        source: existingRecord.source,
        blocksCreated: existingRecord.blocksCreated,
        upserted: false
      },
      blocks: blocks.map(toBlockDto),
      blocksCreated: existingRecord.blocksCreated
    };
  }

  // Resolve target workspace (create page here).
  const { workspaceId } = await findDefaultWorkspace(userId);
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  let pageId: string;
  let pageTitle: string;
  let newBlocksCreated = 0;
  let newBlocks: Block[] = [];

  if (existingRecord && existingRecord.payloadHash !== payloadHash) {
    // Same chat, different payload: append only messages not yet processed.
    const previouslyProcessed = new Set(existingRecord.processedMessageIds);
    const newMessages = input.messages.filter((m: ChatMessage) => !previouslyProcessed.has(m.id));
    if (newMessages.length === 0) {
      // Nothing new to add; treat as a no-op replay with the existing hash.
      const page = await PageModel.findById(existingRecord.pageId)
        .lean<PageLean>()
        .exec();
      if (!page) {
        throw new AppError('Imported page no longer exists', 404, 'PAGE_NOT_FOUND');
      }
      return {
        page: {
          id: String(page._id),
          workspaceId: String(page.workspaceId),
          title: page.title
        },
        importRecord: {
          id: String(existingRecord._id),
          externalChatId: existingRecord.externalChatId,
          source: existingRecord.source,
          blocksCreated: existingRecord.blocksCreated,
          upserted: false
        },
        blocks: [],
        blocksCreated: 0
      };
    }

    pageId = String(existingRecord.pageId);
    pageTitle = input.title;

    const allNewBlocks: ParsedBlockDraft[] = [];
    for (const message of newMessages) {
      allNewBlocks.push(...messageToBlocks(message));
    }

    if (allNewBlocks.length > MAX_IMPORT_BLOCKS_PER_REQUEST) {
      throw new AppError(
        `Import exceeds maximum of ${MAX_IMPORT_BLOCKS_PER_REQUEST} blocks per request`,
        400,
        'IMPORT_LIMIT_EXCEEDED'
      );
    }

    newBlocks = await appendBlocksToPage(pageId, workspaceId, userId, allNewBlocks);
    newBlocksCreated = newBlocks.length;

    // Update the existing record with new hash, message ids, and block count.
    await ChatImportRecordModel.findByIdAndUpdate(
      existingRecord._id,
      {
        $set: {
          payloadHash,
          capturedAt: now,
          processedMessageIds: [
            ...existingRecord.processedMessageIds,
            ...input.messages.map((m: ChatMessage) => m.id)
          ],
          blocksCreated: existingRecord.blocksCreated + newBlocksCreated,
          updatedAt: now
        }
      }
    ).exec();

    // Emit realtime events for newly inserted blocks.
    const broadcaster = getRealtimeBroadcaster();
    for (const block of newBlocks) {
      broadcaster.emitBlockApplied({
        pageId,
        opId: `import:${randomUUID()}`,
        block,
        appliedVersion: block.version,
        actorId: userId,
        opType: 'insert'
      });
    }

    return {
      page: {
        id: pageId,
        workspaceId,
        title: pageTitle
      },
      importRecord: {
        id: String(existingRecord._id),
        externalChatId: existingRecord.externalChatId,
        source: existingRecord.source,
        blocksCreated: newBlocksCreated,
        upserted: true
      },
      blocks: newBlocks,
      blocksCreated: newBlocksCreated
    };
  }

  // Brand new import: create a page and import all messages as blocks.
  const allBlocks: ParsedBlockDraft[] = [];
  for (const message of input.messages) {
    allBlocks.push(...messageToBlocks(message));
  }

  if (allBlocks.length === 0) {
    throw new AppError('Imported chat produced no content blocks', 400, 'INVALID_IMPORT_FORMAT');
  }

  if (allBlocks.length > MAX_IMPORT_BLOCKS_PER_REQUEST) {
    throw new AppError(
      `Import exceeds maximum of ${MAX_IMPORT_BLOCKS_PER_REQUEST} blocks per request`,
      400,
      'IMPORT_LIMIT_EXCEEDED'
    );
  }

  const createdPage = await createPage(workspaceId, userId, {
    title: input.title
  });
  pageId = createdPage.id;
  pageTitle = createdPage.title;

  newBlocks = await appendBlocksToPage(pageId, workspaceId, userId, allBlocks);
  newBlocksCreated = newBlocks.length;

  const recordDoc = await ChatImportRecordModel.create({
    userId,
    source: input.source,
    externalChatId: input.externalChatId,
    pageId,
    workspaceId,
    blocksCreated: newBlocksCreated,
    payloadHash,
    capturedAt: now,
    processedMessageIds: input.messages.map((m: ChatMessage) => m.id)
  });

  const broadcaster = getRealtimeBroadcaster();
  for (const block of newBlocks) {
    broadcaster.emitBlockApplied({
      pageId,
      opId: `import:${randomUUID()}`,
      block,
      appliedVersion: block.version,
      actorId: userId,
      opType: 'insert'
    });
  }

  return {
    page: {
      id: pageId,
      workspaceId,
      title: pageTitle
    },
    importRecord: {
      id: recordDoc.id,
      externalChatId: input.externalChatId,
      source: input.source,
      blocksCreated: newBlocksCreated,
      upserted: true
    },
    blocks: newBlocks,
    blocksCreated: newBlocksCreated
  };
}
