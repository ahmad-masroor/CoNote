import { z } from 'zod';
export {
  AiImportSourceSchema,
  ImportAiChatWrapperRequestSchema,
  ImportMarkdownJsonRequestSchema,
  type AiImportSource,
  type ImportSourceType as ImportSource
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const ImportPageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();
