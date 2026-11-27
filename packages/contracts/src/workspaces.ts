import { z } from 'zod';
import { UserSummarySchema } from './auth.js';

export const WorkspaceRoleEnum = z.enum(['owner', 'admin', 'member', 'guest']);

export type WorkspaceRole = z.infer<typeof WorkspaceRoleEnum>;

export const AssignableWorkspaceRoleEnum = z.enum(['admin', 'member', 'guest']);

export type AssignableWorkspaceRole = z.infer<typeof AssignableWorkspaceRoleEnum>;

export const WORKSPACE_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(100),
  slug: z.string().regex(WORKSPACE_SLUG_REGEX),
  ownerId: z.string(),
  isArchived: z.boolean(),
  role: WorkspaceRoleEnum.optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type Workspace = z.infer<typeof WorkspaceSchema>;

export const WorkspaceMemberSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  userId: z.string(),
  role: WorkspaceRoleEnum,
  user: UserSummarySchema.optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const CreateWorkspaceRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Workspace name is required')
      .max(100, 'Workspace name must be at most 100 characters'),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, 'Workspace slug must be at least 2 characters')
      .max(64, 'Workspace slug must be at most 64 characters')
      .regex(
        WORKSPACE_SLUG_REGEX,
        'Workspace slug must contain only lowercase letters, numbers, and hyphens'
      )
      .optional()
  })
  .strict();

export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequestSchema>;

export const UpdateWorkspaceRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Workspace name must not be empty')
      .max(100, 'Workspace name must be at most 100 characters')
      .optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, 'Workspace slug must be at least 2 characters')
      .max(64, 'Workspace slug must be at most 64 characters')
      .regex(
        WORKSPACE_SLUG_REGEX,
        'Workspace slug must contain only lowercase letters, numbers, and hyphens'
      )
      .optional(),
    isArchived: z.boolean().optional()
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined || data.slug !== undefined || data.isArchived !== undefined,
    { message: 'At least one workspace field must be provided' }
  );

export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceRequestSchema>;

export const InviteWorkspaceMemberRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Valid email address is required'),
    role: AssignableWorkspaceRoleEnum.default('member')
  })
  .strict();

export type InviteWorkspaceMemberRequest = z.infer<typeof InviteWorkspaceMemberRequestSchema>;

export const UpdateWorkspaceMemberRoleRequestSchema = z
  .object({
    role: WorkspaceRoleEnum
  })
  .strict();

export type UpdateWorkspaceMemberRoleRequest = z.infer<
  typeof UpdateWorkspaceMemberRoleRequestSchema
>;
