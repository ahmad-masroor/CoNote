import { DatabaseTrashSchema, RowDeleteSchema } from '@conote/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { requireWorkspaceMember, requireWorkspaceRole } from '../permissions/permissions.middleware.js';
import {
  createDatabaseHandler,
  createDatabaseRowHandler,
  createDatabaseViewHandler,
  deleteDatabaseHandler,
  deleteDatabaseRowHandler,
  deleteDatabaseViewHandler,
  purgeDatabaseHandler,
  getRowHandler,
  restoreDatabaseHandler,
  getDatabaseWithRowsHandler,
  listDatabasesHandler,
  updateDatabaseHandler,
  updateDatabaseRowHandler,
  updateDatabaseViewHandler
} from './databases.controller.js';
import {
  CreateDatabaseBodySchema,
  CreateDatabaseRowBodySchema,
  CreateDatabaseViewBodySchema,
  DatabaseIdParamSchema,
  ListDatabaseRowsQuerySchema,
  RowIdParamSchema,
  UpdateDatabaseRowBodySchema,
  ViewIdParamSchema
} from './databases.schema.js';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

const WorkspaceDatabasesParamSchema = z.object({
  wId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
});

const DatabaseRowParamSchema = DatabaseIdParamSchema.merge(RowIdParamSchema);
const DatabaseViewParamSchema = DatabaseIdParamSchema.merge(ViewIdParamSchema);

export const workspaceDatabasesRouter = Router({ mergeParams: true });
const workspaceDatabasesLimiter = createApiRateLimiter();

workspaceDatabasesRouter.get(
  '/:wId/databases',
  requireAuth,
  workspaceDatabasesLimiter,
  validateRequest({ params: WorkspaceDatabasesParamSchema, query: DatabaseTrashSchema }),
  requireWorkspaceMember('wId'),
  listDatabasesHandler
);

workspaceDatabasesRouter.post(
  '/:wId/databases',
  requireAuth,
  workspaceDatabasesLimiter,
  validateRequest({ params: WorkspaceDatabasesParamSchema, body: CreateDatabaseBodySchema }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.EDIT_CONTENT, 'wId'),
  createDatabaseHandler
);

export const databasesRouter = Router();
databasesRouter.use(requireAuth, createApiRateLimiter());

databasesRouter.post(
  '/:id/restore',
  validateRequest({ params: DatabaseIdParamSchema }),
  restoreDatabaseHandler
);
databasesRouter.get('/:id/rows/:rowId', validateRequest({ params: DatabaseRowParamSchema }), getRowHandler);

databasesRouter.get(
  '/:id',
  validateRequest({ params: DatabaseIdParamSchema, query: ListDatabaseRowsQuerySchema }),
  getDatabaseWithRowsHandler
);

databasesRouter.patch(
  '/:id',
  validateRequest({ params: DatabaseIdParamSchema, body: CreateDatabaseBodySchema.partial() }),
  updateDatabaseHandler
);

databasesRouter.delete('/:id', validateRequest({ params: DatabaseIdParamSchema }), deleteDatabaseHandler);

databasesRouter.post(
  '/:id/rows',
  validateRequest({ params: DatabaseIdParamSchema, body: CreateDatabaseRowBodySchema }),
  createDatabaseRowHandler
);

databasesRouter.patch(
  '/:id/rows/:rowId',
  validateRequest({ params: DatabaseRowParamSchema, body: UpdateDatabaseRowBodySchema }),
  updateDatabaseRowHandler
);

databasesRouter.delete(
  '/:id/rows/:rowId',
  validateRequest({ params: DatabaseRowParamSchema, body: RowDeleteSchema }),
  deleteDatabaseRowHandler
);

databasesRouter.post(
  '/:id/views',
  validateRequest({ params: DatabaseIdParamSchema, body: CreateDatabaseViewBodySchema }),
  createDatabaseViewHandler
);

databasesRouter.patch(
  '/:id/views/:viewId',
  validateRequest({ params: DatabaseViewParamSchema, body: CreateDatabaseViewBodySchema.partial() }),
  updateDatabaseViewHandler
);

databasesRouter.delete(
  '/:id/views/:viewId',
  validateRequest({ params: DatabaseViewParamSchema }),
  deleteDatabaseViewHandler
);

databasesRouter.delete(
  '/:id/permanent',
  validateRequest({ params: DatabaseIdParamSchema }),
  purgeDatabaseHandler
);
