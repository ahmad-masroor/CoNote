import { z } from 'zod';
import { BlockPropertiesSchema, BlockTypeEnum } from './blocks.js';

export const MAX_TEMPLATE_BLOCKS = 200;

export const TemplateBlockSchema = z.object({
  type: BlockTypeEnum,
  content: z.string().max(50000),
  properties: BlockPropertiesSchema.optional()
}).strict();

export const PageTemplateRecordSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  description: z.string(),
  blocks: z.array(TemplateBlockSchema),
  createdBy: z.string(),
  createdAt: z.string()
});
export type PageTemplateRecord = z.infer<typeof PageTemplateRecordSchema>;

export const CreatePageTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).default(''),
  blocks: z.array(TemplateBlockSchema).min(1).max(MAX_TEMPLATE_BLOCKS)
}).strict();
export type CreatePageTemplateRequest = z.input<typeof CreatePageTemplateRequestSchema>;
