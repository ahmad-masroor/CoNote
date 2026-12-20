import type {
  AcceptInviteResponse,
  CreateInviteResponse,
  InviteRole,
  WorkspaceInvite
} from '@conote/contracts';
import { generateOpaqueToken, hashToken } from '../../lib/crypto.js';
import { AppError } from '../../middleware/errorHandler.js';
import { createNotification } from '../notifications/notifications.service.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { toUserSummary, UserModel, type UserLean } from '../users/users.model.js';
import {
  toWorkspaceMemberDto,
  WorkspaceMembershipModel,
  WorkspaceModel,
  type WorkspaceLean,
  type WorkspaceMembershipLean
} from '../workspaces/workspaces.model.js';
import { toInviteDto, WorkspaceInviteModel, type WorkspaceInviteLean } from './invites.model.js';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function assertCanInvite(workspaceId: string, actorId: string) {
  const access = await assertWorkspaceAccess(workspaceId, actorId, WORKSPACE_PERMISSIONS.INVITE_MEMBERS);
  if (access.workspace.isArchived) {
    throw new AppError('Cannot invite members to an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }
  return access;
}

export async function listInvites(workspaceId: string, actorId: string): Promise<WorkspaceInvite[]> {
  await assertCanInvite(workspaceId, actorId);
  const docs = await WorkspaceInviteModel.find({ workspaceId, expiresAt: { $gt: new Date() } })
    .sort({ createdAt: -1 })
    .limit(200)
    .lean<WorkspaceInviteLean[]>();
  return docs.map(toInviteDto);
}

/** Inviting an already invited email replaces the old link, which is how a link is resent. */
export async function createInvite(
  workspaceId: string,
  actorId: string,
  email: string,
  role: InviteRole
): Promise<CreateInviteResponse> {
  const { membership } = await assertCanInvite(workspaceId, actorId);
  if (role === 'admin' && membership.role !== 'owner') {
    throw new AppError('Only the workspace owner can invite members with the admin role', 403, 'INSUFFICIENT_PERMISSIONS');
  }
  const existingUser = await UserModel.findOne({ email }).lean<UserLean>();
  if (existingUser && await WorkspaceMembershipModel.exists({ workspaceId, userId: existingUser._id })) {
    throw new AppError('User is already a member of this workspace', 409, 'MEMBER_ALREADY_EXISTS');
  }
  const token = generateOpaqueToken(32);
  const doc = await WorkspaceInviteModel.findOneAndUpdate(
    { workspaceId, email },
    { $set: { role, tokenHash: hashToken(token), invitedBy: actorId, expiresAt: new Date(Date.now() + INVITE_TTL_MS) } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean<WorkspaceInviteLean>();
  return { invite: toInviteDto(doc!), token };
}

export async function revokeInvite(workspaceId: string, inviteId: string, actorId: string): Promise<void> {
  const { membership } = await assertCanInvite(workspaceId, actorId);
  const invite = await WorkspaceInviteModel.findOne({ _id: inviteId, workspaceId }).lean<WorkspaceInviteLean>();
  if (!invite) throw new AppError('Invite not found', 404, 'INVITE_NOT_FOUND');
  if (invite.role === 'admin' && membership.role !== 'owner') {
    throw new AppError('Only the workspace owner can revoke an admin invite', 403, 'INSUFFICIENT_PERMISSIONS');
  }
  await WorkspaceInviteModel.deleteOne({ _id: invite._id });
}

/**
 * The link is the secret. The signed-in email must also match the invited one,
 * so a forwarded link cannot be used by a different account.
 */
export async function acceptInvite(token: string, userId: string): Promise<AcceptInviteResponse> {
  const user = await UserModel.findById(userId).lean<UserLean>();
  const invite = await WorkspaceInviteModel.findOne({
    tokenHash: hashToken(token),
    expiresAt: { $gt: new Date() }
  }).lean<WorkspaceInviteLean>();
  if (!user || !invite || invite.email !== user.email) {
    throw new AppError('This invite link is invalid, expired, or for a different email address', 404, 'INVITE_NOT_FOUND');
  }
  const workspaceId = String(invite.workspaceId);
  const workspace = await WorkspaceModel.findById(workspaceId).lean<WorkspaceLean>();
  if (!workspace || workspace.isArchived) {
    throw new AppError('This workspace is no longer accepting members', 400, 'WORKSPACE_ARCHIVED');
  }
  // Deleting first makes the link single-use under concurrent requests.
  const claimed = await WorkspaceInviteModel.deleteOne({ _id: invite._id, tokenHash: invite.tokenHash });
  if (!claimed.deletedCount) {
    throw new AppError('This invite link has already been used', 404, 'INVITE_NOT_FOUND');
  }
  if (await WorkspaceMembershipModel.exists({ workspaceId, userId })) return { workspaceId };

  const created = await WorkspaceMembershipModel.create({ workspaceId, userId, role: invite.role });
  getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:workspace_member_added', {
    workspaceId,
    member: toWorkspaceMemberDto(created.toObject() as WorkspaceMembershipLean, toUserSummary(user))
  });
  await createNotification({
    userId: String(invite.invitedBy),
    type: 'invite',
    actorId: userId,
    workspaceId,
    message: `${user.fullName} accepted your invite to "${workspace.name}"`
  });
  return { workspaceId };
}
