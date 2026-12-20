import { z } from 'zod';

const SafeWebUrlSchema = z.string().trim().url('URL must be valid').max(2048).refine(value => {
  const protocol = new URL(value).protocol;
  return protocol === 'http:' || protocol === 'https:';
}, 'URL must use HTTP or HTTPS');

export const PageSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  parentPageId: z.string().nullable(),
  title: z.string().min(1).max(200),
  icon: z.string().max(32).nullable(),
  coverUrl: z.string().url().nullable(),
  orderIndex: z.number().int().nonnegative(),
  isDeleted: z.boolean(),
  deletedAt: z.string().datetime().nullable(),
  createdBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type Page = z.infer<typeof PageSchema>;

export interface PageTreeNode extends Page {
  children: PageTreeNode[];
}

export const PageTreeNodeSchema: z.ZodType<PageTreeNode> = PageSchema.extend({
  children: z.lazy(() => z.array(PageTreeNodeSchema))
});

export const CreatePageRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Page title must not be empty')
      .max(200, 'Page title must be at most 200 characters')
      .default('Untitled'),
    parentPageId: z.string().trim().min(1).nullable().optional(),
    icon: z.string().trim().min(1).max(32).nullable().optional(),
    coverUrl: SafeWebUrlSchema.nullable().optional(),
    orderIndex: z.number().int().nonnegative().optional()
  })
  .strict();

export type CreatePageRequest = z.infer<typeof CreatePageRequestSchema>;

export const UpdatePageRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Page title must not be empty')
      .max(200, 'Page title must be at most 200 characters')
      .optional(),
    icon: z.string().trim().min(1).max(32).nullable().optional(),
    coverUrl: SafeWebUrlSchema.nullable().optional()
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined || data.icon !== undefined || data.coverUrl !== undefined,
    { message: 'At least one page field must be provided' }
  );

export type UpdatePageRequest = z.infer<typeof UpdatePageRequestSchema>;

export const ReorderPageRequestSchema = z
  .object({
    parentPageId: z.string().trim().regex(/^[0-9a-fA-F]{24}$/).nullable(),
    orderIndex: z.number().int().nonnegative()
  })
  .strict();

export type ReorderPageRequest = z.infer<typeof ReorderPageRequestSchema>;

export const MAX_DUPLICATE_PAGES = 100;
export const MAX_DUPLICATE_BLOCKS = 2000;

export const DuplicatePageRequestSchema = z
  .object({
    includeChildren: z.boolean().default(false),
    parentPageId: z.string().trim().min(1).nullable().optional(),
    title: z
      .string()
      .trim()
      .min(1, 'Page title must not be empty')
      .max(200, 'Page title must be at most 200 characters')
      .optional()
  })
  .strict();

export type DuplicatePageRequest = z.infer<typeof DuplicatePageRequestSchema>;

export const DuplicatePageResponseSchema = z.object({
  page: PageSchema,
  pagesCreated: z.number().int().positive(),
  blocksCreated: z.number().int().nonnegative()
});

export type DuplicatePageResponse = z.infer<typeof DuplicatePageResponseSchema>;
