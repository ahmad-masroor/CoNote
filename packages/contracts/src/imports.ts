import { z } from 'zod';
import { BlockSchema } from './blocks.js';

export const ImportSourceTypeSchema = z.enum(['chatgpt', 'claude', 'gemini', 'markdown']);
export type ImportSourceType = z.infer<typeof ImportSourceTypeSchema>;

export const AiImportSourceSchema = z.enum(['chatgpt', 'claude', 'gemini']);
export type AiImportSource = z.infer<typeof AiImportSourceSchema>;

export const ImportRecordSchema = z.object({
  id: z.string(),
  pageId: z.string(),
  workspaceId: z.string(),
  sourceType: ImportSourceTypeSchema,
  originalFileName: z.string(),
  blocksCreated: z.number().int().nonnegative(),
  importedBy: z.string(),
  createdAt: z.string()
});

export type ImportRecord = z.infer<typeof ImportRecordSchema>;

export const ImportBlocksResultSchema = z.object({
  importRecord: ImportRecordSchema,
  blocks: z.array(BlockSchema),
  blocksCreated: z.number().int().nonnegative()
});

export type ImportBlocksResult = z.infer<typeof ImportBlocksResultSchema>;

export const ImportMarkdownJsonRequestSchema = z
  .object({
    content: z.string().optional(),
    markdown: z.string().optional(),
    fileName: z.string().trim().min(1).max(200).optional()
  })
  .strict()
  .refine((data) => typeof data.content === 'string' || typeof data.markdown === 'string', {
    message: 'Either "content" or "markdown" string is required'
  });

export type ImportMarkdownJsonRequest = z.infer<typeof ImportMarkdownJsonRequestSchema>;

export const ImportAiChatWrapperRequestSchema = z
  .object({
    sourceType: AiImportSourceSchema.optional(),
    fileName: z.string().trim().min(1).max(200).optional(),
    data: z.unknown()
  })
  .strict();

export type ImportAiChatWrapperRequest = z.infer<typeof ImportAiChatWrapperRequestSchema>;
