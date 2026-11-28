import { z } from 'zod';
export {
  ListNotificationsQuerySchema,
  type ListNotificationsQuery
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const NotificationIdParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid notification ID format')
  })
  .strict();
