import { z } from 'zod';
import { PaginationQuerySchema } from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const VersionsPageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();

export const VersionIdParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid version ID format')
  })
  .strict();

export const RestorePageVersionParamsSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format'),
    vId: z.string().regex(OBJECT_ID_REGEX, 'Invalid version ID format')
  })
  .strict();

export const CreateVersionBodySchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Version title must not be empty')
      .max(200, 'Version title must be at most 200 characters')
      .nullable()
      .optional()
  })
  .strict();

export type CreateVersionBody = z.infer<typeof CreateVersionBodySchema>;
export const ListVersionsQuerySchema = PaginationQuerySchema;
