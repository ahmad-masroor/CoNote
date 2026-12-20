import { z } from 'zod';
import { BlockSchema } from './blocks.js';
import { PaginationMetaSchema, PaginationQuerySchema } from './api.js';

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
  /** Number of chat messages kept for the original transcript; 0 when none. */
  turnCount: z.number().int().nonnegative(),
  createdAt: z.string()
});

export type ImportRecord = z.infer<typeof ImportRecordSchema>;

export const ListPageImportsQuerySchema = PaginationQuerySchema.pick({ page: true, limit: true }).strict();
export type ListPageImportsQuery = z.infer<typeof ListPageImportsQuerySchema>;

export const PageImportsResponseSchema = z.object({
  items: z.array(ImportRecordSchema),
  pagination: PaginationMetaSchema
});
export type PageImportsResponse = z.infer<typeof PageImportsResponseSchema>;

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
    data: z.unknown(),
    /** Positions, from the preview response, of the messages to import. */
    selectedTurns: z.array(z.number().int().min(0)).min(1).max(5000).optional()
  })
  .strict();

export const ChatTurnSchema = z.object({ role: z.enum(['user', 'assistant']), text: z.string(), conversation: z.number().int().nonnegative().optional() });
export type ChatTurnDto = z.infer<typeof ChatTurnSchema>;
export type ImportConversation = { title: string; start: number; count: number };
export type ImportPreview = { sourceType: AiImportSource; turns: ChatTurnDto[]; conversations: ImportConversation[] };
export type ImportTranscript = { turns: ChatTurnDto[]; truncated: boolean };

export type ImportAiChatWrapperRequest = z.infer<typeof ImportAiChatWrapperRequestSchema>;
