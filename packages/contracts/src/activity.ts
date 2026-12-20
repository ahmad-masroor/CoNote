import { z } from 'zod';

export const ActivityTypeSchema = z.enum(['page_created', 'page_edited', 'comment', 'import']);
export type ActivityType = z.infer<typeof ActivityTypeSchema>;

export const ActivityItemSchema = z.object({
  id: z.string(),
  type: ActivityTypeSchema,
  actorId: z.string(),
  actorName: z.string(),
  pageId: z.string(),
  pageTitle: z.string(),
  at: z.string()
});
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30)
}).strict();
export type ActivityQuery = z.infer<typeof ActivityQuerySchema>;

export type PageLastEdit = { userId: string; fullName: string; at: string };
