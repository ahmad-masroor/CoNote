import { z } from 'zod';
import { BlockSchema } from './blocks.js';

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant']),
  markdown: z.string(),
  attachments: z.array(z.string().url()).optional(),
  artifacts: z.array(
    z.object({
      title: z.string().min(1),
      language: z.string().optional(),
      content: z.string()
    })
  ).optional()
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ChatImportRequestSchema = z.object({
  source: z.enum(['chatgpt', 'claude', 'gemini']),
  externalChatId: z.string().min(1),
  sourceUrl: z.string().url().optional(),
  title: z.string().trim().min(1).max(200),
  model: z.string().optional(),
  capturedAt: z.string().datetime().optional(),
  messages: z.array(ChatMessageSchema).min(1)
}).strict();
export type ChatImportRequest = z.infer<typeof ChatImportRequestSchema>;

export const ChatIntegrationRecordSchema = z.object({
  id: z.string(),
  userId: z.string(),
  source: z.string(),
  externalChatId: z.string(),
  pageId: z.string(),
  workspaceId: z.string(),
  blocksCreated: z.number().int().nonnegative(),
  payloadHash: z.string(),
  capturedAt: z.string(),
  processedMessageIds: z.array(z.string())
});
export type ChatIntegrationRecord = z.infer<typeof ChatIntegrationRecordSchema>;

export const ChatImportResultSchema = z.object({
  page: z.object({
    id: z.string(),
    workspaceId: z.string(),
    title: z.string()
  }),
  importRecord: z.object({
    id: z.string(),
    externalChatId: z.string(),
    source: z.string(),
    blocksCreated: z.number().int().nonnegative(),
    upserted: z.boolean()
  }),
  blocks: z.array(BlockSchema),
  blocksCreated: z.number().int().nonnegative()
});
export type ChatImportResult = z.infer<typeof ChatImportResultSchema>;
