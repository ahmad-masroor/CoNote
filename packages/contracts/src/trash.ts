import { z } from 'zod';
import { PaginationQuerySchema } from './api.js';
import { PageSchema } from './pages.js';

export const TRASH_RETENTION_DAYS = 30;
export const TRASH_PURGE_BATCH_SIZE = 50;
export const TRASH_PURGE_MAX_BATCHES = 4;

export const TrashPageItemSchema = PageSchema.extend({
  descendantCount: z.number().int().nonnegative()
});

export type TrashPageItem = z.infer<typeof TrashPageItemSchema>;

export const ListTrashQuerySchema = PaginationQuerySchema.extend({
  q: z.string().trim().max(100).optional()
}).strict();

export type ListTrashQuery = z.infer<typeof ListTrashQuerySchema>;

export const TrashPurgeCountsSchema = z.object({
  deletedPages: z.number().int().nonnegative(),
  deletedBlocks: z.number().int().nonnegative()
});

export type TrashPurgeCounts = z.infer<typeof TrashPurgeCountsSchema>;

export const PermanentDeletePageResultSchema = TrashPurgeCountsSchema.extend({
  deleted: z.literal(true),
  pageId: z.string()
});

export type PermanentDeletePageResult = z.infer<typeof PermanentDeletePageResultSchema>;

export const EmptyTrashResultSchema = TrashPurgeCountsSchema.extend({
  hasMore: z.boolean()
});

export type EmptyTrashResult = z.infer<typeof EmptyTrashResultSchema>;
