import { z } from 'zod';
import { PaginationQuerySchema } from './api.js';

export const NotificationTypeSchema = z.enum(['mention', 'comment', 'invite', 'permission_change']);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const NotificationPreferencesSchema = z.object({
  mention: z.boolean(),
  comment: z.boolean(),
  invite: z.boolean(),
  permission_change: z.boolean()
}).strict();
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const UpdateNotificationPreferencesRequestSchema = NotificationPreferencesSchema.partial()
  .refine(value => Object.keys(value).length > 0, { message: 'At least one preference must be provided' });
export type UpdateNotificationPreferencesRequest = z.infer<typeof UpdateNotificationPreferencesRequestSchema>;

export const NotificationSchema = z.object({
  id: z.string(),
  userId: z.string(),
  type: NotificationTypeSchema,
  actorId: z.string(),
  pageId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  blockId: z.string().nullable().optional(),
  commentId: z.string().nullable().optional(),
  message: z.string(),
  isRead: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export type Notification = z.infer<typeof NotificationSchema>;

export const ListNotificationsQuerySchema = PaginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true')
}).strict();

export type ListNotificationsQuery = z.infer<typeof ListNotificationsQuerySchema>;
