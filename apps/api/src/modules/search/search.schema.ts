import { z } from 'zod';
import { PaginationQuerySchema } from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const WorkspaceSearchParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
  })
  .strict();

export const WorkspaceSearchQuerySchema = PaginationQuerySchema.extend({
  q: z
    .string({ required_error: 'Search query "q" is required' })
    .trim()
    .min(1, 'Search query must not be empty')
    .max(100, 'Search query must be at most 100 characters'),
  type: z.enum(['all', 'pages', 'blocks']).default('all'),
  limit: z.coerce.number().int().min(1).max(50).default(20)
}).strict();

export type WorkspaceSearchQuery = z.infer<typeof WorkspaceSearchQuerySchema>;
