import { randomBytes } from 'node:crypto';
import type {
  CreateWorkspaceRequest,
  InviteWorkspaceMemberRequest,
  PaginationMeta,
  PaginationQuery,
  UpdateWorkspaceRequest,
  Workspace,
  WorkspaceMember,
  WorkspaceRole
} from '@conote/contracts';
import { withOptionalTransaction } from '../../db/transaction.js';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../middleware/errorHandler.js';
import { createNotification } from '../notifications/notifications.service.js';
import { WORKSPACE_ROLE_WEIGHT } from '../permissions/permissions.constants.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { toUserSummary, UserModel, type UserLean } from '../users/users.model.js';
import {
  toWorkspaceDto,
  toWorkspaceMemberDto,
  WorkspaceMembershipModel,
  WorkspaceModel,
  type WorkspaceLean,
  type WorkspaceMembershipLean
} from './workspaces.model.js';
import type { ListWorkspacesQuery } from './workspaces.schema.js';

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function slugifyWorkspaceName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 52);
  return base.length >= 2 ? base : 'workspace';
}

function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages
  };
}

async function resolveAvailableSlug(name: string, explicitSlug?: string): Promise<string> {
  if (explicitSlug) {
    const existing = await WorkspaceModel.findOne({ slug: explicitSlug }).lean().exec();
    if (existing) {
      throw new AppError('A workspace with this slug already exists', 409, 'WORKSPACE_SLUG_EXISTS');
    }
    return explicitSlug;
  }

  const base = slugifyWorkspaceName(name);
  const existingBase = await WorkspaceModel.findOne({ slug: base }).lean().exec();
  if (!existingBase) {
    return base;
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `${base}-${randomBytes(2).toString('hex')}`;
    const existingCandidate = await WorkspaceModel.findOne({ slug: candidate }).lean().exec();
    if (!existingCandidate) {
      return candidate;
    }
  }

  return `${base}-${randomBytes(4).toString('hex')}`;
}

export async function createWorkspace(
  ownerId: string,
  input: CreateWorkspaceRequest
): Promise<Workspace> {
  const slug = await resolveAvailableSlug(input.name, input.slug);

  let createdWorkspace: WorkspaceLean;
  try {
    const doc = await WorkspaceModel.create({
      name: input.name.trim(),
      slug,
      ownerId,
      isArchived: false
    });
    createdWorkspace = doc.toObject() as WorkspaceLean;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError('A workspace with this slug already exists', 409, 'WORKSPACE_SLUG_EXISTS');
    }
    throw error;
  }

  try {
    await WorkspaceMembershipModel.create({
      workspaceId: createdWorkspace._id,
      userId: ownerId,
      role: 'owner'
    });
  } catch (error) {
    await WorkspaceModel.deleteOne({ _id: createdWorkspace._id }).exec().catch(() => undefined);
    throw error;
  }

  return toWorkspaceDto(createdWorkspace, 'owner');
}

export async function listUserWorkspaces(
  userId: string,
  query: ListWorkspacesQuery
): Promise<{ items: Workspace[]; meta: PaginationMeta }> {
  const memberships = await WorkspaceMembershipModel.find({ userId })
    .lean<WorkspaceMembershipLean[]>()
    .exec();

  if (memberships.length === 0) {
    return {
      items: [],
      meta: buildPaginationMeta(query.page, query.limit, 0)
    };
  }

  const roleByWorkspaceId = new Map<string, WorkspaceRole>();
  const workspaceIds = memberships.map((m) => {
    const id = String(m.workspaceId);
    roleByWorkspaceId.set(id, m.role);
    return m.workspaceId;
  });

  const filter: Record<string, unknown> = { _id: { $in: workspaceIds } };
  if (!query.includeArchived) {
    filter.isArchived = false;
  }

  const skip = (query.page - 1) * query.limit;
  const [total, workspaces] = await Promise.all([
    WorkspaceModel.countDocuments(filter).exec(),
    WorkspaceModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean<WorkspaceLean[]>()
      .exec()
  ]);

  const items = workspaces.map((ws) =>
    toWorkspaceDto(ws, roleByWorkspaceId.get(String(ws._id)))
  );

  return {
    items,
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}

export async function getWorkspaceDetails(
  workspaceId: string,
  actorRole: WorkspaceRole
): Promise<Workspace> {
  const workspace = await WorkspaceModel.findById(workspaceId).lean<WorkspaceLean>().exec();
  if (!workspace) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }

  return toWorkspaceDto(workspace, actorRole);
}

async function assertWorkspaceNotArchived(
  workspaceId: string,
  actionLabel: string
): Promise<WorkspaceLean> {
  const workspace = await WorkspaceModel.findById(workspaceId).lean<WorkspaceLean>().exec();
  if (!workspace) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }
  if (workspace.isArchived) {
    throw new AppError(`Cannot ${actionLabel} in an archived workspace`, 400, 'WORKSPACE_ARCHIVED');
  }
  return workspace;
}

async function transferWorkspaceOwnership(
  workspaceId: string,
  actorId: string,
  targetUserId: string,
  previousTargetRole: WorkspaceRole
): Promise<WorkspaceMembershipLean> {
  return withOptionalTransaction(async (dbSession) => {
    const opts = dbSession ? { session: dbSession } : undefined;
    const isTransactional = dbSession !== null;

    // 1. Promote target member first, guarded on their observed prior role.
    const promotedTarget = await WorkspaceMembershipModel.findOneAndUpdate(
      { workspaceId, userId: targetUserId, role: previousTargetRole },
      { $set: { role: 'owner' } },
      { new: true, ...(opts ?? {}) }
    )
      .lean<WorkspaceMembershipLean>()
      .exec();

    if (!promotedTarget) {
      throw new AppError(
        'Target membership changed during ownership transfer',
        409,
        'OWNERSHIP_TRANSFER_CONFLICT'
      );
    }

    // 2. Transfer Workspace.ownerId, compensating step 1 on failure in standalone MongoDB.
    try {
      const updatedWorkspace = await WorkspaceModel.findOneAndUpdate(
        { _id: workspaceId, ownerId: actorId },
        { $set: { ownerId: targetUserId } },
        { new: true, ...(opts ?? {}) }
      )
        .lean<WorkspaceLean>()
        .exec();

      if (!updatedWorkspace) {
        throw new AppError(
          'Workspace owner changed during ownership transfer',
          409,
          'OWNERSHIP_TRANSFER_CONFLICT'
        );
      }
    } catch (error) {
      if (!isTransactional) {
        await WorkspaceMembershipModel.findOneAndUpdate(
          { workspaceId, userId: targetUserId, role: 'owner' },
          { $set: { role: previousTargetRole } }
        )
          .exec()
          .catch((compErr) => {
            logger.error(
              'Failed to compensate target membership after workspace ownerId update failure',
              {
                workspaceId,
                targetUserId,
                error: compErr instanceof Error ? compErr.message : String(compErr)
              }
            );
          });
      }
      throw error;
    }

    // 3. Demote previous owner to admin, compensating steps 2 and 1 on failure in standalone MongoDB.
    try {
      const demotedActor = await WorkspaceMembershipModel.findOneAndUpdate(
        { workspaceId, userId: actorId, role: 'owner' },
        { $set: { role: 'admin' } },
        { new: true, ...(opts ?? {}) }
      )
        .lean<WorkspaceMembershipLean>()
        .exec();

      if (!demotedActor) {
        throw new AppError(
          'Previous owner membership changed during ownership transfer',
          409,
          'OWNERSHIP_TRANSFER_CONFLICT'
        );
      }
    } catch (error) {
      if (!isTransactional) {
        await WorkspaceModel.findOneAndUpdate(
          { _id: workspaceId, ownerId: targetUserId },
          { $set: { ownerId: actorId } }
        )
          .exec()
          .catch((compErr) => {
            logger.error('Failed to compensate workspace ownerId after actor demotion failure', {
              workspaceId,
              actorId,
              error: compErr instanceof Error ? compErr.message : String(compErr)
            });
          });

        await WorkspaceMembershipModel.findOneAndUpdate(
          { workspaceId, userId: targetUserId, role: 'owner' },
          { $set: { role: previousTargetRole } }
        )
          .exec()
          .catch((compErr) => {
            logger.error(
              'Failed to compensate target membership after actor demotion failure',
              {
                workspaceId,
                targetUserId,
                error: compErr instanceof Error ? compErr.message : String(compErr)
              }
            );
          });
      }
      throw error;
    }

    return promotedTarget;
  });
}

export async function updateWorkspace(
  workspaceId: string,
  actorRole: WorkspaceRole,
  input: UpdateWorkspaceRequest
): Promise<Workspace> {
  if (input.isArchived !== undefined && actorRole !== 'owner') {
    throw new AppError(
      'Only the workspace owner can archive or restore a workspace',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  const existingWorkspace = await WorkspaceModel.findById(workspaceId).lean<WorkspaceLean>().exec();
  if (!existingWorkspace) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }

  // Allow owner to unarchive (isArchived: false), while blocking all other updates on archived workspaces.
  if (existingWorkspace.isArchived && input.isArchived !== false) {
    throw new AppError('Cannot update an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }

  if (input.slug !== undefined) {
    const slugOwner = await WorkspaceModel.findOne({ slug: input.slug }).lean<WorkspaceLean>().exec();
    if (slugOwner && String(slugOwner._id) !== workspaceId) {
      throw new AppError('A workspace with this slug already exists', 409, 'WORKSPACE_SLUG_EXISTS');
    }
  }

  const updateFields: Partial<{ name: string; slug: string; isArchived: boolean }> = {};
  if (input.name !== undefined) updateFields.name = input.name.trim();
  if (input.slug !== undefined) updateFields.slug = input.slug;
  if (input.isArchived !== undefined) updateFields.isArchived = input.isArchived;

  try {
    const updated = await WorkspaceModel.findByIdAndUpdate(
      workspaceId,
      { $set: updateFields },
      { new: true, runValidators: true }
    )
      .lean<WorkspaceLean>()
      .exec();

    if (!updated) {
      throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
    }

    const workspace = toWorkspaceDto(updated, actorRole);
    const broadcaster = getRealtimeBroadcaster();
    broadcaster.emitWorkspaceEvent(workspaceId, 'server:workspace_updated', { workspace });
    if (input.isArchived === true && !existingWorkspace.isArchived) {
      await broadcaster.evictWorkspace(workspaceId, 'WORKSPACE_ARCHIVED');
    }
    return workspace;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError('A workspace with this slug already exists', 409, 'WORKSPACE_SLUG_EXISTS');
    }
    throw error;
  }
}

export async function archiveWorkspace(
  workspaceId: string,
  actorRole: WorkspaceRole
): Promise<Workspace> {
  const updated = await WorkspaceModel.findByIdAndUpdate(
    workspaceId,
    { $set: { isArchived: true } },
    { new: true }
  )
    .lean<WorkspaceLean>()
    .exec();

  if (!updated) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }

  const workspace = toWorkspaceDto(updated, actorRole);
  const broadcaster = getRealtimeBroadcaster();
  broadcaster.emitWorkspaceEvent(workspaceId, 'server:workspace_updated', { workspace });
  await broadcaster.evictWorkspace(workspaceId, 'WORKSPACE_ARCHIVED');
  return workspace;
}

export async function listWorkspaceMembers(
  workspaceId: string,
  query: PaginationQuery
): Promise<{ items: WorkspaceMember[]; meta: PaginationMeta }> {
  const filter = { workspaceId };
  const skip = (query.page - 1) * query.limit;

  const [total, memberships] = await Promise.all([
    WorkspaceMembershipModel.countDocuments(filter).exec(),
    WorkspaceMembershipModel.find(filter)
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(query.limit)
      .lean<WorkspaceMembershipLean[]>()
      .exec()
  ]);

  const userIds = memberships.map((m) => m.userId);
  const users =
    userIds.length > 0
      ? await UserModel.find({ _id: { $in: userIds } }).lean<UserLean[]>().exec()
      : [];

  const userMap = new Map<string, UserLean>();
  for (const user of users) {
    userMap.set(String(user._id), user);
  }

  const items = memberships.map((membership) => {
    const user = userMap.get(String(membership.userId));
    return toWorkspaceMemberDto(membership, user ? toUserSummary(user) : undefined);
  });

  return {
    items,
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}

export async function inviteWorkspaceMember(
  workspaceId: string,
  actorRole: WorkspaceRole,
  input: InviteWorkspaceMemberRequest,
  actorId?: string
): Promise<WorkspaceMember> {
  if (actorRole === 'admin' && input.role === 'admin') {
    throw new AppError(
      'Only the workspace owner can invite members with the admin role',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  const workspaceDoc = await assertWorkspaceNotArchived(workspaceId, 'invite members');

  const targetUser = await UserModel.findOne({ email: input.email.trim().toLowerCase() })
    .lean<UserLean>()
    .exec();

  if (!targetUser) {
    throw new AppError('No user found with that email address', 404, 'USER_NOT_FOUND');
  }

  const existingMembership = await WorkspaceMembershipModel.findOne({
    workspaceId,
    userId: targetUser._id
  })
    .lean<WorkspaceMembershipLean>()
    .exec();

  if (existingMembership) {
    throw new AppError('User is already a member of this workspace', 409, 'MEMBER_ALREADY_EXISTS');
  }

  try {
    const created = await WorkspaceMembershipModel.create({
      workspaceId,
      userId: targetUser._id,
      role: input.role
    });

    const member = toWorkspaceMemberDto(
      created.toObject() as WorkspaceMembershipLean,
      toUserSummary(targetUser)
    );
    getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:workspace_member_added', {
      workspaceId,
      member
    });
    if (actorId) {
      await createNotification({
        userId: String(targetUser._id),
        type: 'invite',
        actorId,
        workspaceId,
        message: `You were added to workspace "${workspaceDoc.name}" as ${input.role}`
      });
    }
    return member;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError('User is already a member of this workspace', 409, 'MEMBER_ALREADY_EXISTS');
    }
    throw error;
  }
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  targetUserId: string,
  actorId: string,
  actorRole: WorkspaceRole,
  newRole: WorkspaceRole
): Promise<WorkspaceMember> {
  const targetMembership = await WorkspaceMembershipModel.findOne({
    workspaceId,
    userId: targetUserId
  })
    .lean<WorkspaceMembershipLean>()
    .exec();

  if (!targetMembership) {
    throw new AppError('Workspace member not found', 404, 'MEMBER_NOT_FOUND');
  }

  if (targetMembership.role === 'owner') {
    throw new AppError('Cannot demote the workspace owner directly', 400, 'CANNOT_DEMOTE_OWNER');
  }

  if (actorRole === 'admin') {
    if (targetMembership.role === 'admin' || newRole === 'admin' || newRole === 'owner') {
      throw new AppError(
        'Only the workspace owner can assign or modify admin/owner roles',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }
  }

  if (newRole === 'owner' && actorRole !== 'owner') {
    throw new AppError(
      'Only the current workspace owner can transfer ownership',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  await assertWorkspaceNotArchived(workspaceId, 'update member roles');

  let updated: WorkspaceMembershipLean | null;
  if (newRole === 'owner') {
    updated = await transferWorkspaceOwnership(
      workspaceId,
      actorId,
      targetUserId,
      targetMembership.role
    );
  } else {
    updated = await WorkspaceMembershipModel.findOneAndUpdate(
      { workspaceId, userId: targetUserId },
      { $set: { role: newRole } },
      { new: true }
    )
      .lean<WorkspaceMembershipLean>()
      .exec();
  }

  if (!updated) {
    throw new AppError('Workspace member not found', 404, 'MEMBER_NOT_FOUND');
  }

  const targetUser = await UserModel.findById(targetUserId).lean<UserLean>().exec();
  const member = toWorkspaceMemberDto(updated, targetUser ? toUserSummary(targetUser) : undefined);
  const broadcaster = getRealtimeBroadcaster();
  broadcaster.emitWorkspaceEvent(workspaceId, 'server:workspace_member_updated', {
    workspaceId,
    member
  });
  if (WORKSPACE_ROLE_WEIGHT[newRole] < WORKSPACE_ROLE_WEIGHT[targetMembership.role]) {
    await broadcaster.evictWorkspaceUser(workspaceId, targetUserId, 'ROLE_REVOKED');
  }
  if (newRole === 'owner' && targetUserId !== actorId) {
    await broadcaster.evictWorkspaceUser(workspaceId, actorId, 'ROLE_REVOKED');
  }
  await createNotification({
    userId: targetUserId,
    type: 'permission_change',
    actorId,
    workspaceId,
    message: `Your role in the workspace was updated from ${targetMembership.role} to ${newRole}`
  });
  return member;
}

export async function removeWorkspaceMember(
  workspaceId: string,
  targetUserId: string,
  actorId: string,
  actorRole: WorkspaceRole
): Promise<{ removed: true; workspaceId: string; userId: string }> {
  const targetMembership = await WorkspaceMembershipModel.findOne({
    workspaceId,
    userId: targetUserId
  })
    .lean<WorkspaceMembershipLean>()
    .exec();

  if (!targetMembership) {
    throw new AppError('Workspace member not found', 404, 'MEMBER_NOT_FOUND');
  }

  if (targetMembership.role === 'owner') {
    throw new AppError(
      'Cannot remove the workspace owner; transfer ownership or archive the workspace instead',
      400,
      'CANNOT_REMOVE_OWNER'
    );
  }

  const isSelf = targetUserId === actorId;
  if (!isSelf) {
    if (actorRole !== 'owner' && actorRole !== 'admin') {
      throw new AppError(
        'You do not have permission to remove workspace members',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }
    if (actorRole === 'admin' && targetMembership.role === 'admin') {
      throw new AppError(
        'Only the workspace owner can remove an admin',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }
  }

  await assertWorkspaceNotArchived(workspaceId, 'remove members');

  await WorkspaceMembershipModel.deleteOne({ _id: targetMembership._id }).exec();

  const broadcaster = getRealtimeBroadcaster();
  broadcaster.emitWorkspaceEvent(workspaceId, 'server:workspace_member_removed', {
    workspaceId,
    userId: targetUserId
  });
  await broadcaster.evictWorkspaceUser(workspaceId, targetUserId, 'REMOVED_FROM_WORKSPACE');

  return {
    removed: true,
    workspaceId,
    userId: targetUserId
  };
}
