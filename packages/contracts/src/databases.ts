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


const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/).refine(id => !(id in Object.prototype));
const label = z.string().trim().min(1).max(100);
export const PropertyTypeSchema = z.enum([
  'title','text','number','select','multi-select','status','date','checkbox','person',
  'url','email','phone','created','edited'
]);
export const DatabasePropertySchema = z.object({
  id: key, name: label, type: PropertyTypeSchema,
  options: z.array(z.object({ name: label, color: z.string().regex(/^#[0-9a-f]{6}$/i) }))
    .max(100).refine(items => new Set(items.map(o => o.name)).size === items.length).optional()
}).strict();
export type DatabaseProperty = z.infer<typeof DatabasePropertySchema>;
export const DatabasePropertiesSchema = z.array(DatabasePropertySchema).min(1).max(64).refine(items =>
  items.filter(p => p.type === 'title').length === 1 && items.some(p => p.id === 'title' && p.type === 'title')
  && new Set(items.map(p => p.id)).size === items.length
  && new Set(items.map(p => p.name.toLowerCase())).size === items.length,
  'Use unique property names and IDs and one title property');
export const DatabaseFilterSchema = z.object({
  field: key, op: z.enum(['is','isNot','contains','before','after','empty','filled']),
  value: z.union([z.string().max(500),z.boolean(),z.number().finite()]).optional()
}).strict();
const mode = z.enum(['and','or']);
export const ViewConfigSchema = z.object({
  search: z.string().max(200).optional(), mode: mode.optional(),
  groups: z.array(z.object({ mode, rules: z.array(DatabaseFilterSchema).max(12) })).max(8).optional(),
  sort: key.optional(), descending: z.boolean().optional(), group: key.optional(),
  date: key.optional(), week: z.boolean().optional(), chart: z.enum(['bar','line','pie']).optional(),
  hidden: z.array(key).max(64).optional(), collapsed: z.array(z.string().max(200)).max(100).optional(),
  widths: z.record(key,z.number().int().min(90).max(600)).optional(),
  calculations: z.record(key,z.enum(['count','sum','average'])).optional(),
  cover: key.optional()
}).strict();
export type ViewConfig = z.infer<typeof ViewConfigSchema>;
export type DatabaseFilter = z.infer<typeof DatabaseFilterSchema>;
export const DatabaseQuerySchema = z.object({
  viewId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  cursor: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});
const cells = z.record(key,z.unknown());
export const DatabaseSchema = z.object({
  id: z.string(),
  columns: DatabasePropertiesSchema.optional(),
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
  columns: DatabasePropertiesSchema.optional(),
  name: z.string().trim().min(1, 'Database name must not be empty').max(200),
  description: z.string().max(1000).optional(),
  icon: z.string().trim().min(1).max(32).nullable().optional(),
  coverUrl: z.string().trim().url('coverUrl must be a valid URL').max(2048).nullable().optional()
}).strict();
export type CreateDatabaseRequest = z.infer<typeof CreateDatabaseRequestSchema>;

export const CreateDatabaseRowRequestSchema = z.object({
  properties: cells.default({}),
  duplicateId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  pageId: z.string().regex(/^[a-f0-9]{24}$/i).nullable().optional()
}).strict();
export type CreateDatabaseRowRequest = z.infer<typeof CreateDatabaseRowRequestSchema>;

export const UpdateDatabaseRowRequestSchema = z.object({
  properties: cells.optional(),
  expectedVersion: z.number().int().nonnegative(),
  beforeId: z.string().regex(/^[a-f0-9]{24}$/i).nullable().optional(),
  orderKey: z.string().min(1).max(256).optional()
}).strict();
export type UpdateDatabaseRowRequest = z.infer<typeof UpdateDatabaseRowRequestSchema>;

export const CreateDatabaseViewRequestSchema = z.object({
  name: z.string().trim().min(1, 'View name must not be empty').max(200),
  type: DatabaseViewTypeEnum,
  config: ViewConfigSchema.default({})
}).strict();
export type CreateDatabaseViewRequest = z.infer<typeof CreateDatabaseViewRequestSchema>;

export const DatabaseListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  rowCount: z.number().int().nonnegative()
});
export type DatabaseListItem = z.infer<typeof DatabaseListItemSchema>;

export const DatabaseResultSchema = z.object({
  database: DatabaseSchema, rows: z.array(DatabaseRowSchema), views: z.array(DatabaseViewSchema),
  nextCursor: z.string().nullable(), total: z.number().int().nonnegative()
});
export type DatabaseResult = z.infer<typeof DatabaseResultSchema>;
export const DatabaseTrashSchema = z.object({ trash: z.enum(['true','false']).optional() });
export const RowDeleteSchema = z.object({ expectedVersion: z.number().int().nonnegative() });
