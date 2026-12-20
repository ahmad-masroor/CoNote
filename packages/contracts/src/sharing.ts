import { z } from 'zod';
import { BlockSchema } from './blocks.js';
import { PageSchema } from './pages.js';
import { WorkspaceRoleEnum } from './workspaces.js';

/**
 * Share link permissions are kept for backwards compatibility only.
 * `comment` and `edit` are reserved and ignored: public links are read-only,
 * and private links require an authenticated workspace member.
 */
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
    /** Reserved compatibility field. The UI only creates `view` links; stored values do not grant write access. */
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

export const PageAccessMemberSchema = z.object({
  userId: z.string(),
  fullName: z.string(),
  email: z.string().email(),
  avatarUrl: z.string().url().nullable().optional(),
  color: z.string(),
  role: WorkspaceRoleEnum
});

export type PageAccessMember = z.infer<typeof PageAccessMemberSchema>;

export const PageAccessResponseSchema = z.object({
  pageId: z.string(),
  workspaceId: z.string(),
  members: z.array(PageAccessMemberSchema),
  shareLinks: z.array(ShareLinkSchema)
});

export type PageAccessResponse = z.infer<typeof PageAccessResponseSchema>;

export const DuplicateSharedPageRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1, 'workspaceId is required')
  })
  .strict();

export type DuplicateSharedPageRequest = z.infer<typeof DuplicateSharedPageRequestSchema>;
