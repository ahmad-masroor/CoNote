import { z } from 'zod';
import {
  CreateWorkspaceRequestSchema,
  InviteWorkspaceMemberRequestSchema,
  PaginationQuerySchema,
  UpdateWorkspaceMemberRoleRequestSchema,
  UpdateWorkspaceRequestSchema
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export {
  CreateWorkspaceRequestSchema,
  InviteWorkspaceMemberRequestSchema,
  PaginationQuerySchema,
  UpdateWorkspaceMemberRoleRequestSchema,
  UpdateWorkspaceRequestSchema
};

export const WorkspaceIdParamSchema = z.object({
  id: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
});

export const WorkspaceMemberParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format'),
  userId: z.string().regex(OBJECT_ID_REGEX, 'Invalid user ID format')
});

export const ListWorkspacesQuerySchema = PaginationQuerySchema.extend({
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional()
});

export type ListWorkspacesQuery = z.infer<typeof ListWorkspacesQuerySchema>;
