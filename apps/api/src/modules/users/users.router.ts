import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { UpdateNotificationPreferencesRequestSchema, UpdateSidebarPreferencesRequestSchema } from '@conote/contracts';
import { getNotificationPreferences, updateNotificationPreferences } from './users.service.js';
import { requireWorkspaceMember } from '../permissions/permissions.middleware.js';
import { getMeHandler, getSidebarPreferencesHandler, updateMeHandler, updateSidebarPreferencesHandler } from './users.controller.js';
import { UpdateProfileRequestSchema, WorkspacePreferencesParamsSchema } from './users.schema.js';

export const usersRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get('/me', getMeHandler);
usersRouter.get('/me/notification-preferences', async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await getNotificationPreferences(req.user!.id) });
  } catch (error) {
    next(error);
  }
});
usersRouter.patch('/me/notification-preferences', validateRequest({ body: UpdateNotificationPreferencesRequestSchema }), async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await updateNotificationPreferences(req.user!.id, req.body) });
  } catch (error) {
    next(error);
  }
});
usersRouter.patch('/me', validateRequest({ body: UpdateProfileRequestSchema }), updateMeHandler);
usersRouter.get('/:workspaceId/sidebar-preferences', validateRequest({ params: WorkspacePreferencesParamsSchema }), requireWorkspaceMember('workspaceId'), getSidebarPreferencesHandler);
usersRouter.patch('/:workspaceId/sidebar-preferences', validateRequest({ params: WorkspacePreferencesParamsSchema, body: UpdateSidebarPreferencesRequestSchema }), requireWorkspaceMember('workspaceId'), updateSidebarPreferencesHandler);
