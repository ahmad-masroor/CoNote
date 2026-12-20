import { z } from 'zod';
import {
  CreateDatabaseRequestSchema as CreateDatabaseBodySchema,
  CreateDatabaseRowRequestSchema as CreateDatabaseRowBodySchema,
  UpdateDatabaseRowRequestSchema as UpdateDatabaseRowBodySchema,
  CreateDatabaseViewRequestSchema as CreateDatabaseViewBodySchema,
  DatabaseQuerySchema as ListDatabaseRowsQuerySchema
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

export {
  CreateDatabaseBodySchema,
  CreateDatabaseRowBodySchema,
  UpdateDatabaseRowBodySchema,
  CreateDatabaseViewBodySchema,
  ListDatabaseRowsQuerySchema
};
export type CreateDatabaseBody = z.infer<typeof CreateDatabaseBodySchema>;
export type CreateDatabaseRowBody = z.infer<typeof CreateDatabaseRowBodySchema>;
export type UpdateDatabaseRowBody = z.infer<typeof UpdateDatabaseRowBodySchema>;
export type CreateDatabaseViewBody = z.infer<typeof CreateDatabaseViewBodySchema>;
export type ListDatabaseRowsQuery = z.infer<typeof ListDatabaseRowsQuerySchema>;
