import { z } from 'zod';
export {
  AiImportSourceSchema,
  ImportAiChatWrapperRequestSchema,
  ImportMarkdownJsonRequestSchema,
  ListPageImportsQuerySchema,
  type AiImportSource,
  type ImportSourceType as ImportSource,
  type ListPageImportsQuery
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const ImportPageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();

export const ImportRecordParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format'),
    recordId: z.string().regex(OBJECT_ID_REGEX, 'Invalid import record ID format')
  })
  .strict();
