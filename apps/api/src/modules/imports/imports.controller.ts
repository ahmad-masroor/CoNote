import type { NextFunction, Request, Response } from 'express';
import { config } from '../../config/index.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  AiImportSourceSchema,
  ImportAiChatWrapperRequestSchema,
  ImportMarkdownJsonRequestSchema
} from '@conote/contracts';
import { getImportTranscript, importAiChatIntoPage, importMarkdownIntoPage, listPageImportRecords, previewAiChatImport } from './imports.service.js';
import type { ListPageImportsQuery } from '@conote/contracts';
import { assertSafeObjectStructure, safeJsonParse } from './parsers/sanitize.js';

interface ExtractedMultipartFile {
  content: string;
  fileName?: string;
  sourceType?: string;
}

function extractMultipartPayload(rawBuffer: Buffer, contentType: string): ExtractedMultipartFile {
  if (rawBuffer.byteLength > config.MAX_IMPORT_FILE_SIZE_BYTES) {
    throw new AppError('Imported file exceeds maximum allowed size', 413, 'PAYLOAD_TOO_LARGE');
  }

  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!boundaryMatch) {
    throw new AppError('Missing multipart boundary header', 400, 'VALIDATION_ERROR');
  }
  const boundary = boundaryMatch[1] ?? boundaryMatch[2];
  const raw = rawBuffer.toString('utf8');
  const parts = raw.split(`--${boundary}`);

  let fileContent: string | undefined;
  let fileName: string | undefined;
  let sourceType: string | undefined;

  for (const part of parts) {
    if (!part.includes('Content-Disposition:')) continue;
    const headerEnd = part.indexOf('\r\n\r\n');
    const altHeaderEnd = part.indexOf('\n\n');
    const sepIdx = headerEnd !== -1 ? headerEnd : altHeaderEnd;
    const sepLen = headerEnd !== -1 ? 4 : 2;
    if (sepIdx === -1) continue;

    const headers = part.slice(0, sepIdx);
    const body = part.slice(sepIdx + sepLen).replace(/\r?\n$/, '');
    const nameMatch = /name="([^"]+)"/i.exec(headers);
    const fnMatch = /filename="([^"]*)"/i.exec(headers);
    const fieldName = nameMatch?.[1];

    if (fnMatch || fieldName === 'file' || fieldName === 'content' || fieldName === 'markdown') {
      fileContent = body;
      if (fnMatch?.[1]) {
        fileName = fnMatch[1];
      }
    } else if (fieldName === 'sourceType') {
      sourceType = body.trim();
    } else if (fieldName === 'fileName' && !fileName) {
      fileName = body.trim();
    }
  }

  if (fileContent === undefined) {
    throw new AppError('No import file field found in multipart upload', 400, 'VALIDATION_ERROR');
  }

  return { content: fileContent, fileName, sourceType };
}

export async function importMarkdownHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let markdown = '';
    let fileName: string | undefined;

    if (Buffer.isBuffer(req.body)) {
      if (contentType.includes('multipart/form-data')) {
        const extracted = extractMultipartPayload(req.body, contentType);
        markdown = extracted.content;
        fileName = extracted.fileName;
      } else {
        if (req.body.byteLength > config.MAX_IMPORT_FILE_SIZE_BYTES) {
          throw new AppError('Imported file exceeds maximum allowed size', 413, 'PAYLOAD_TOO_LARGE');
        }
        markdown = req.body.toString('utf8');
      }
    } else if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > config.MAX_IMPORT_FILE_SIZE_BYTES) {
        throw new AppError('Imported file exceeds maximum allowed size', 413, 'PAYLOAD_TOO_LARGE');
      }
      markdown = req.body;
    } else {
      const parsed = ImportMarkdownJsonRequestSchema.parse(req.body);
      markdown = parsed.content ?? parsed.markdown ?? '';
      fileName = parsed.fileName;
      if (Buffer.byteLength(markdown, 'utf8') > config.MAX_IMPORT_FILE_SIZE_BYTES) {
        throw new AppError('Imported file exceeds maximum allowed size', 413, 'PAYLOAD_TOO_LARGE');
      }
    }

    const result = await importMarkdownIntoPage(req.params.id, req.user!.id, markdown, fileName);
    res.status(201).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function listPageImportsHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listPageImportRecords(req.params.id, req.user!.id, req.query as unknown as ListPageImportsQuery);
    res.status(200).json({ success: true, data: result.items, meta: result.pagination });
  } catch (error) { next(error); }
}

export async function importAiChatHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let payload: unknown = req.body;
    let sourceTypeRaw: unknown;
    let fileName: string | undefined;
    let selectedTurns: number[] | undefined;

    if (Buffer.isBuffer(req.body)) {
      if (contentType.includes('multipart/form-data')) {
        const extracted = extractMultipartPayload(req.body, contentType);
        payload = safeJsonParse(extracted.content);
        fileName = extracted.fileName;
        sourceTypeRaw = extracted.sourceType;
      } else {
        if (req.body.byteLength > config.MAX_IMPORT_FILE_SIZE_BYTES) {
          throw new AppError('Imported file exceeds maximum allowed size', 413, 'PAYLOAD_TOO_LARGE');
        }
        payload = safeJsonParse(req.body.toString('utf8'));
      }
    } else if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > config.MAX_IMPORT_FILE_SIZE_BYTES) {
        throw new AppError('Imported file exceeds maximum allowed size', 413, 'PAYLOAD_TOO_LARGE');
      }
      payload = safeJsonParse(req.body);
    } else if (typeof req.body === 'object' && req.body !== null) {
      assertSafeObjectStructure(req.body);
      if ('data' in req.body) {
        const wrapped = ImportAiChatWrapperRequestSchema.parse(req.body);
        payload = wrapped.data;
        sourceTypeRaw = wrapped.sourceType;
        fileName = wrapped.fileName;
        selectedTurns = wrapped.selectedTurns;
      }
    }

    const sourceType =
      sourceTypeRaw !== undefined ? AiImportSourceSchema.parse(sourceTypeRaw) : undefined;

    const result = await importAiChatIntoPage(req.params.id, req.user!.id, payload, {
      sourceType,
      fileName,
      selectedTurns
    });
    res.status(201).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function previewAiChatHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const wrapped = ImportAiChatWrapperRequestSchema.parse(req.body);
    assertSafeObjectStructure(wrapped.data);
    const data = await previewAiChatImport(req.params.id, req.user!.id, wrapped.data, wrapped.sourceType);
    res.status(200).json({ success: true, data });
  } catch (error) { next(error); }
}

export async function importTranscriptHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getImportTranscript(req.params.id, req.params.recordId, req.user!.id);
    res.status(200).json({ success: true, data });
  } catch (error) { next(error); }
}
