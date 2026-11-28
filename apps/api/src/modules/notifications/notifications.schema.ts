import { z } from 'zod';
import { PaginationQuerySchema } from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const NotificationIdParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid notification ID format')
  })
  .strict();

export const ListNotificationsQuerySchema = PaginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true')
}).strict();

export type ListNotificationsQuery = z.infer<typeof ListNotificationsQuerySchema>;
