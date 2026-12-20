import { raw, Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  AcceptInviteRequestSchema,
  ActivityQuerySchema,
  BoardLayoutSchema,
  CreateInviteRequestSchema,
  CreatePageTemplateRequestSchema,
  MAX_ZIP_BYTES
} from '@conote/contracts';
import { createApiRateLimiter, createImportRateLimiter, createInviteRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { AppError } from '../../middleware/errorHandler.js';
import { importZipIntoWorkspace } from '../imports/zipImport.service.js';
import { listWorkspaceActivity } from '../activity/activity.service.js';
import { getBoard, getBoardLayout, saveBoardLayout } from '../board/board.service.js';
import { acceptInvite, createInvite, listInvites, revokeInvite } from '../invites/invites.service.js';
import { createTemplate, deleteTemplate, listTemplates } from '../templates/templates.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');
const workspaceParams = z.object({ id: objectId }).strict();
const childParams = z.object({ id: objectId, childId: objectId }).strict();

/** Authorization lives in each service, so every handler passes the caller through. */
const handle = (status: number, work: (req: Request) => Promise<unknown>): RequestHandler =>
  async (req: Request, res: Response, next) => {
    try {
      const data = await work(req);
      res.status(status).json({ success: true, data: data ?? null });
    } catch (error) {
      next(error);
    }
  };

// Per-route auth: this mounts beside workspacesRouter, which applies its own.
export const workspaceExtrasRouter = Router();
const limiter = createApiRateLimiter();
const inviteLimiter = createInviteRateLimiter();
const guard = [requireAuth, limiter];

workspaceExtrasRouter.get('/:id/activity', ...guard,
  validateRequest({ params: workspaceParams, query: ActivityQuerySchema }),
  handle(200, req => listWorkspaceActivity(req.params.id, req.user!.id, Number(req.query.limit))));

workspaceExtrasRouter.get('/:id/board', ...guard, validateRequest({ params: workspaceParams }),
  handle(200, req => getBoard(req.params.id, req.user!.id)));
workspaceExtrasRouter.get('/:id/board-layout', ...guard, validateRequest({ params: workspaceParams }),
  handle(200, req => getBoardLayout(req.params.id, req.user!.id)));
workspaceExtrasRouter.put('/:id/board-layout', ...guard,
  validateRequest({ params: workspaceParams, body: BoardLayoutSchema }),
  handle(200, req => saveBoardLayout(req.params.id, req.user!.id, req.body)));

workspaceExtrasRouter.get('/:id/templates', ...guard, validateRequest({ params: workspaceParams }),
  handle(200, req => listTemplates(req.params.id, req.user!.id)));
workspaceExtrasRouter.post('/:id/templates', ...guard,
  validateRequest({ params: workspaceParams, body: CreatePageTemplateRequestSchema }),
  handle(201, req => createTemplate(req.params.id, req.user!.id, req.body)));
workspaceExtrasRouter.delete('/:id/templates/:childId', ...guard, validateRequest({ params: childParams }),
  handle(200, req => deleteTemplate(req.params.id, req.params.childId, req.user!.id)));

workspaceExtrasRouter.get('/:id/invites', ...guard, validateRequest({ params: workspaceParams }),
  handle(200, req => listInvites(req.params.id, req.user!.id)));
workspaceExtrasRouter.post('/:id/invites', requireAuth, inviteLimiter,
  validateRequest({ params: workspaceParams, body: CreateInviteRequestSchema }),
  handle(201, req => createInvite(req.params.id, req.user!.id, req.body.email, req.body.role)));
workspaceExtrasRouter.delete('/:id/invites/:childId', ...guard, validateRequest({ params: childParams }),
  handle(200, req => revokeInvite(req.params.id, req.params.childId, req.user!.id)));

workspaceExtrasRouter.post('/:id/import-zip', requireAuth, createImportRateLimiter(),
  validateRequest({ params: workspaceParams }),
  raw({ type: ['application/zip', 'application/octet-stream'], limit: MAX_ZIP_BYTES, inflate: false }),
  handle(201, req => {
    if (!Buffer.isBuffer(req.body)) throw new AppError('Upload the ZIP file as application/zip', 400, 'VALIDATION_ERROR');
    return importZipIntoWorkspace(req.params.id, req.user!.id, req.body);
  }));

export const invitesRouter = Router();
invitesRouter.post('/accept', requireAuth, createInviteRateLimiter(),
  validateRequest({ body: AcceptInviteRequestSchema }),
  handle(200, req => acceptInvite(req.body.token, req.user!.id)));
