import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  listNotificationsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler
} from './notifications.controller.js';
import {
  ListNotificationsQuerySchema,
  NotificationIdParamSchema
} from './notifications.schema.js';

export function createNotificationsRouter(): Router {
  const router = Router();
  router.use(requireAuth, createApiRateLimiter());

  router.get(
    '/',
    validateRequest({ query: ListNotificationsQuerySchema }),
    listNotificationsHandler
  );

  router.patch(
    '/:id/read',
    validateRequest({ params: NotificationIdParamSchema }),
    markNotificationReadHandler
  );

  router.post('/read-all', markAllNotificationsReadHandler);

  return router;
}

export const notificationsRouter = createNotificationsRouter();
