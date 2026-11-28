import { z } from 'zod';
import { BlockSchema } from './blocks.js';
import { PageSchema } from './pages.js';

export const SharePermissionSchema = z.enum(['view', 'comment', 'edit']);
export type SharePermission = z.infer<typeof SharePermissionSchema>;

export const ShareLinkSchema = z.object({
  id: z.string(),
  pageId: z.string(),
  workspaceId: z.string(),
  token: z.string(),
  permission: SharePermissionSchema,
  isPublic: z.boolean(),
  expiresAt: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export type ShareLink = z.infer<typeof ShareLinkSchema>;

export const SharedPageSummarySchema = z.object({
  id: z.string(),
  permission: SharePermissionSchema,
  isPublic: z.boolean(),
  expiresAt: z.string().nullable()
});

export type SharedPageSummary = z.infer<typeof SharedPageSummarySchema>;

export const SharedPageResponseSchema = z.object({
  share: SharedPageSummarySchema,
  page: PageSchema,
  blocks: z.array(BlockSchema)
});

export type SharedPageResponse = z.infer<typeof SharedPageResponseSchema>;

export const CreateShareLinkRequestSchema = z
  .object({
    permission: SharePermissionSchema.default('view'),
    isPublic: z.boolean().default(true),
    expiresAt: z
      .string()
      .datetime({ message: 'expiresAt must be a valid ISO-8601 datetime' })
      .nullable()
      .optional()
      .refine(
        (value) => !value || new Date(value).getTime() > Date.now(),
        'expiresAt must be in the future'
      )
  })
  .strict();

export type CreateShareLinkRequest = z.infer<typeof CreateShareLinkRequestSchema>;
