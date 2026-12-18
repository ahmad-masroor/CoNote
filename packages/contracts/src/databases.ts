import { z } from 'zod';

export const DatabaseViewTypeEnum = z.enum([
  'table',
  'kanban',
  'calendar',
  'gallery',
  'list',
  'chart'
]);
export type DatabaseViewType = z.infer<typeof DatabaseViewTypeEnum>;

export const DatabaseSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string().min(1).max(200),
  slug: z.string().min(1).max(100),
  description: z.string().max(1000).optional(),
  icon: z.string().max(32).nullable(),
  coverUrl: z.string().url().max(2048).nullable(),
  orderIndex: z.number().int().nonnegative(),
  isDeleted: z.boolean(),
  deletedAt: z.string().datetime().nullable(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type Database = z.infer<typeof DatabaseSchema>;

export const DatabaseRowSchema = z.object({
  id: z.string(),
  databaseId: z.string(),
  pageId: z.string().nullable(),
  properties: z.record(z.string(), z.unknown()).default({}),
  orderKey: z.string().min(1).max(256),
  version: z.number().int().nonnegative(),
  isDeleted: z.boolean(),
  deletedAt: z.string().datetime().nullable(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type DatabaseRow = z.infer<typeof DatabaseRowSchema>;

export const DatabaseViewSchema = z.object({
  id: z.string(),
  databaseId: z.string(),
  name: z.string().min(1).max(200),
  type: DatabaseViewTypeEnum,
  config: z.record(z.string(), z.unknown()).default({}),
  orderIndex: z.number().int().nonnegative(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type DatabaseView = z.infer<typeof DatabaseViewSchema>;

export const CreateDatabaseRequestSchema = z.object({
  name: z.string().trim().min(1, 'Database name must not be empty').max(200),
  description: z.string().max(1000).optional(),
  icon: z.string().trim().min(1).max(32).nullable().optional(),
  coverUrl: z.string().trim().url('coverUrl must be a valid URL').max(2048).nullable().optional()
}).strict();
export type CreateDatabaseRequest = z.infer<typeof CreateDatabaseRequestSchema>;

export const CreateDatabaseRowRequestSchema = z.object({
  properties: z.record(z.string(), z.unknown()).default({}),
  pageId: z.string().nullable().optional()
}).strict();
export type CreateDatabaseRowRequest = z.infer<typeof CreateDatabaseRowRequestSchema>;

export const UpdateDatabaseRowRequestSchema = z.object({
  properties: z.record(z.string(), z.unknown()).optional(),
  orderKey: z.string().min(1).max(256).optional()
}).strict();
export type UpdateDatabaseRowRequest = z.infer<typeof UpdateDatabaseRowRequestSchema>;

export const CreateDatabaseViewRequestSchema = z.object({
  name: z.string().trim().min(1, 'View name must not be empty').max(200),
  type: DatabaseViewTypeEnum,
  config: z.record(z.string(), z.unknown()).default({})
}).strict();
export type CreateDatabaseViewRequest = z.infer<typeof CreateDatabaseViewRequestSchema>;

export const DatabaseListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  rowCount: z.number().int().nonnegative()
});
export type DatabaseListItem = z.infer<typeof DatabaseListItemSchema>;
