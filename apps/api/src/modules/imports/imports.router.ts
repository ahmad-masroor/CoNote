import express, { Router } from 'express';
import { config } from '../../config/index.js';
import { createImportRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { importAiChatHandler, importMarkdownHandler, importTranscriptHandler, listPageImportsHandler, previewAiChatHandler } from './imports.controller.js';
import { ImportPageParamSchema, ImportRecordParamSchema, ListPageImportsQuerySchema } from './imports.schema.js';

export function createPageImportsRouter(): Router {
  const router = Router();
  const limiter = createImportRateLimiter();
  const limit = config.MAX_IMPORT_FILE_SIZE_BYTES;

  router.get(
    '/:id/import-records',
    requireAuth,
    limiter,
    validateRequest({ params: ImportPageParamSchema, query: ListPageImportsQuerySchema }),
    listPageImportsHandler
  );

  const importBodyParsers = [
    express.json({ limit }),
    express.text({ type: ['text/markdown', 'text/plain'], limit }),
    express.raw({ type: ['multipart/form-data', 'application/octet-stream'], limit })
  ];

  router.get(
    '/:id/import-records/:recordId/transcript',
    requireAuth,
    limiter,
    validateRequest({ params: ImportRecordParamSchema }),
    importTranscriptHandler
  );

  router.post(
    '/:id/import-ai-chat/preview',
    requireAuth,
    limiter,
    express.json({ limit }),
    validateRequest({ params: ImportPageParamSchema }),
    previewAiChatHandler
  );

  router.post(
    '/:id/import-ai-chat',
    requireAuth,
    limiter,
    ...importBodyParsers,
    validateRequest({ params: ImportPageParamSchema }),
    importAiChatHandler
  );

  router.post(
    '/:id/import-markdown',
    requireAuth,
    limiter,
    ...importBodyParsers,
    validateRequest({ params: ImportPageParamSchema }),
    importMarkdownHandler
  );

  return router;
}

export const pageImportsRouter = createPageImportsRouter();
