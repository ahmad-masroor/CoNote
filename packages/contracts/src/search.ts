import { z } from 'zod';
import { PaginationQuerySchema } from './api.js';
import { BlockTypeEnum } from './blocks.js';

export const SearchResourceTypeSchema = z.enum(['all', 'pages', 'blocks']);
export type SearchResourceType = z.infer<typeof SearchResourceTypeSchema>;

export const SearchResultItemSchema = z.object({
  kind: z.enum(['page', 'block']),
  workspaceId: z.string(),
  pageId: z.string(),
  pageTitle: z.string(),
  blockId: z.string().optional(),
  blockType: BlockTypeEnum.optional(),
  snippet: z.string(),
  updatedAt: z.string()
});

export type SearchResultItem = z.infer<typeof SearchResultItemSchema>;

export const WorkspaceSearchRequestSchema = PaginationQuerySchema.extend({
  q: z
    .string({ required_error: 'Search query "q" is required' })
    .trim()
    .min(1, 'Search query must not be empty')
    .max(100, 'Search query must be at most 100 characters'),
  type: SearchResourceTypeSchema.default('all'),
  limit: z.coerce.number().int().min(1).max(50).default(20)
}).strict();

export type WorkspaceSearchRequest = z.infer<typeof WorkspaceSearchRequestSchema>;
