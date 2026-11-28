import { z } from 'zod';
import { BlockSchema } from './blocks.js';

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional()
});

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const PaginationMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable().optional()
});

export type PaginationMeta = z.infer<typeof PaginationMetaSchema>;

export const ApiErrorDetailSchema = z.object({
  field: z.string().optional(),
  message: z.string(),
  code: z.string().optional()
});

export const VersionConflictDetailsSchema = z.object({
  currentVersion: z.number().int().positive(),
  currentBlock: BlockSchema
});

export type VersionConflictDetails = z.infer<typeof VersionConflictDetailsSchema>;

export const ApiErrorPayloadSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.union([z.array(ApiErrorDetailSchema), VersionConflictDetailsSchema]).optional(),
  timestamp: z.string().datetime(),
  path: z.string().optional()
});

export type ApiErrorPayload = z.infer<typeof ApiErrorPayloadSchema>;

export interface ApiResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta | Record<string, unknown>;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorPayload;
}
