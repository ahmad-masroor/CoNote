import { z } from 'zod';

export const InviteRoleSchema = z.enum(['admin', 'member', 'guest']);
export type InviteRole = z.infer<typeof InviteRoleSchema>;

export const WorkspaceInviteSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  email: z.string(),
  role: InviteRoleSchema,
  invitedBy: z.string(),
  expiresAt: z.string(),
  createdAt: z.string()
});
export type WorkspaceInvite = z.infer<typeof WorkspaceInviteSchema>;

export const CreateInviteRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: InviteRoleSchema.default('member')
}).strict();
export type CreateInviteRequest = z.input<typeof CreateInviteRequestSchema>;

/** The token is returned once, at creation. Only its hash is stored. */
export type CreateInviteResponse = { invite: WorkspaceInvite; token: string };

export const AcceptInviteRequestSchema = z.object({
  token: z.string().min(20).max(200)
}).strict();
export type AcceptInviteRequest = z.infer<typeof AcceptInviteRequestSchema>;
export type AcceptInviteResponse = { workspaceId: string };
