import { z } from 'zod';
export {
  CreateVersionRequestSchema,
  UpdateVersionRequestSchema,
  PaginationQuerySchema as ListVersionsQuerySchema,
  type CreateVersionRequest,
  type UpdateVersionRequest
} from '@conote/contracts';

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
