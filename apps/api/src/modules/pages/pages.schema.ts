import { z } from 'zod';
import { CreatePageRequestSchema, PaginationQuerySchema } from '@conote/contracts';

export {
  DuplicatePageRequestSchema,
  type DuplicatePageRequest
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

const SafeWebUrlSchema = z
  .string()
  .trim()
  .url('URL must be valid')
  .max(2048)
  .refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  }, 'URL must use HTTP or HTTPS');

const NullableObjectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_REGEX, 'Invalid parentPageId format')
  .nullable()
  .optional();

export const WorkspacePagesParamSchema = z.object({
  wId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
});

export const PageIdParamSchema = z.object({
  id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
});

export const CreatePageBodySchema = CreatePageRequestSchema.extend({
  parentPageId: NullableObjectIdSchema
}).strict();

export const UpdatePageBodySchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Page title must not be empty')
      .max(200, 'Page title must be at most 200 characters')
      .optional(),
    parentPageId: NullableObjectIdSchema,
    icon: z
      .string()
      .trim()
      .min(1, 'Icon must not be empty')
      .max(32, 'Icon must be at most 32 characters')
      .nullable()
      .optional(),
    coverUrl: SafeWebUrlSchema.nullable().optional(),
    orderIndex: z.number().int().nonnegative().optional()
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.parentPageId !== undefined ||
      data.icon !== undefined ||
      data.coverUrl !== undefined ||
      data.orderIndex !== undefined,
    { message: 'At least one page field must be provided' }
  );

export const ListPagesQuerySchema = PaginationQuerySchema.extend({
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  parentPageId: z
    .union([z.literal('null'), z.string().regex(OBJECT_ID_REGEX, 'Invalid parentPageId format')])
    .optional()
});

export type ListPagesQuery = z.infer<typeof ListPagesQuerySchema>;

export const GetPageQuerySchema = z.object({
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional()
});

export type GetPageQuery = z.infer<typeof GetPageQuerySchema>;
