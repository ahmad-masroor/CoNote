import { z } from 'zod';
import {
  Database,
  DatabaseRow,
  DatabaseView,
  DatabaseViewTypeEnum
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const DatabaseIdParamSchema = z.object({
  id: z.string().regex(OBJECT_ID_REGEX, 'Invalid database ID format')
});

export const RowIdParamSchema = z.object({
  rowId: z.string().regex(OBJECT_ID_REGEX, 'Invalid row ID format')
});

export const ViewIdParamSchema = z.object({
  viewId: z.string().regex(OBJECT_ID_REGEX, 'Invalid view ID format')
});

export const CreateDatabaseBodySchema = z.object({
  name: z.string().trim().min(1, 'Database name must not be empty').max(200),
  description: z.string().max(1000).optional(),
  icon: z.string().trim().min(1).max(32).nullable().optional(),
  coverUrl: z.string().trim().url('coverUrl must be a valid URL').max(2048).nullable().optional()
}).strict();

export type CreateDatabaseBody = z.infer<typeof CreateDatabaseBodySchema>;

export const CreateDatabaseRowBodySchema = z.object({
  properties: z.record(z.string(), z.unknown()).default({}),
  pageId: z.string().nullable().optional()
}).strict();

export type CreateDatabaseRowBody = z.infer<typeof CreateDatabaseRowBodySchema>;

export const UpdateDatabaseRowBodySchema = z.object({
  properties: z.record(z.string(), z.unknown()).optional(),
  orderKey: z.string().min(1).max(256).optional()
}).strict();

export type UpdateDatabaseRowBody = z.infer<typeof UpdateDatabaseRowBodySchema>;

export const CreateDatabaseViewBodySchema = z.object({
  name: z.string().trim().min(1, 'View name must not be empty').max(200),
  type: DatabaseViewTypeEnum,
  config: z.record(z.string(), z.unknown()).default({})
}).strict();

export type CreateDatabaseViewBody = z.infer<typeof CreateDatabaseViewBodySchema>;

export const ListDatabaseRowsQuerySchema = z.object({
  viewId: z.string().regex(OBJECT_ID_REGEX, 'Invalid view ID format').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export type ListDatabaseRowsQuery = z.infer<typeof ListDatabaseRowsQuerySchema>;

export type {
  Database,
  DatabaseRow,
  DatabaseView,
  DatabaseViewTypeEnum
};
