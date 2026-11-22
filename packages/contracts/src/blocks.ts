import { z } from 'zod';

export const BlockTypeEnum = z.enum([
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bullet_list',
  'numbered_list',
  'checklist',
  'code_block',
  'quote',
  'divider',
  'callout'
]);

export type BlockType = z.infer<typeof BlockTypeEnum>;

export const BlockPropertiesSchema = z.object({
  checked: z.boolean().optional(),
  language: z.string().optional(),
  calloutType: z.enum(['info', 'warning', 'tip', 'caution']).optional(),
  level: z.number().int().min(1).max(3).optional()
}).catchall(z.unknown());

export type BlockProperties = z.infer<typeof BlockPropertiesSchema>;

export const BlockSchema = z.object({
  id: z.string().uuid(),
  pageId: z.string(),
  workspaceId: z.string(),
  type: BlockTypeEnum,
  content: z.string(),
  properties: BlockPropertiesSchema.default({}),
  orderKey: z.string().min(1), // Fractional index or deterministic position key
  version: z.number().int().nonnegative(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type Block = z.infer<typeof BlockSchema>;

export const BlockOperationTypeEnum = z.enum([
  'insert',
  'update',
  'delete',
  'move'
]);

export type BlockOperationType = z.infer<typeof BlockOperationTypeEnum>;

export const BlockOperationSchema = z.object({
  opId: z.string().uuid(),
  type: BlockOperationTypeEnum,
  blockId: z.string().uuid(),
  pageId: z.string(),
  workspaceId: z.string(),
  expectedVersion: z.number().int().nonnegative(),
  payload: z.object({
    type: BlockTypeEnum.optional(),
    content: z.string().optional(),
    properties: BlockPropertiesSchema.optional(),
    orderKey: z.string().optional()
  }),
  clientId: z.string(),
  timestamp: z.string().datetime()
});

export type BlockOperation = z.infer<typeof BlockOperationSchema>;
