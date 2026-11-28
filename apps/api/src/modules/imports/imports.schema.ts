import { z } from 'zod';
import type { ImportSourceType } from './imports.model.js';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const ImportPageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();

export const AiImportSourceSchema = z.enum(['chatgpt', 'claude', 'gemini']);
export type AiImportSource = z.infer<typeof AiImportSourceSchema>;

export const ImportMarkdownJsonBodySchema = z
  .object({
    content: z.string().optional(),
    markdown: z.string().optional(),
    fileName: z.string().trim().min(1).max(200).optional()
  })
  .strict()
  .refine((data) => typeof data.content === 'string' || typeof data.markdown === 'string', {
    message: 'Either "content" or "markdown" string is required'
  });

export const ImportAiChatWrapperSchema = z
  .object({
    sourceType: AiImportSourceSchema.optional(),
    fileName: z.string().trim().min(1).max(200).optional(),
    data: z.unknown()
  })
  .strict();

export type ImportSource = ImportSourceType;
