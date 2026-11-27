import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKSPACE_PERMISSIONS } from './permissions.constants.js';
import { assertWorkspaceAccess, hasMinimumWorkspaceRole } from './permissions.service.js';

const stores = vi.hoisted(() => ({
  workspaces: [] as Array<{
    _id: Types.ObjectId;
    name: string;
    slug: string;
    ownerId: Types.ObjectId;
    isArchived: boolean;
    createdAt: Date;
    updatedAt: Date;
  }>,
  memberships: [] as Array<{
    _id: Types.ObjectId;
    workspaceId: Types.ObjectId;
    userId: Types.ObjectId;
    role: 'owner' | 'admin' | 'member' | 'guest';
    createdAt: Date;
    updatedAt: Date;
  }>
}));

vi.mock('../workspaces/workspaces.model.js', () => ({
  WorkspaceModel: {
    findById: (id: string) => ({
      lean: () => ({
        exec: async () => stores.workspaces.find((w) => String(w._id) === String(id)) ?? null
      })
    })
  },
  WorkspaceMembershipModel: {
    findOne: (filter: { workspaceId: string; userId: string }) => ({
      lean: () => ({
        exec: async () =>
          stores.memberships.find(
            (m) =>
              String(m.workspaceId) === String(filter.workspaceId) &&
              String(m.userId) === String(filter.userId)
          ) ?? null
      })
    })
  }
}));

describe('Permissions service and hierarchy', () => {
  beforeEach(() => {
    stores.workspaces.length = 0;
    stores.memberships.length = 0;
  });

  it('evaluates role hierarchy accurately', () => {
    expect(hasMinimumWorkspaceRole('owner', 'admin')).toBe(true);
    expect(hasMinimumWorkspaceRole('admin', 'member')).toBe(true);
    expect(hasMinimumWorkspaceRole('member', 'guest')).toBe(true);
    expect(hasMinimumWorkspaceRole('guest', 'member')).toBe(false);
    expect(hasMinimumWorkspaceRole('member', 'admin')).toBe(false);
  });

  it('enforces tenant isolation and role checks in assertWorkspaceAccess', async () => {
    const workspaceId = new Types.ObjectId();
    const memberId = new Types.ObjectId();
    const outsiderId = new Types.ObjectId();
    const now = new Date();

    stores.workspaces.push({
      _id: workspaceId,
      name: 'Engineering',
      slug: 'engineering',
      ownerId: memberId,
      isArchived: false,
      createdAt: now,
      updatedAt: now
    });

    stores.memberships.push({
      _id: new Types.ObjectId(),
      workspaceId,
      userId: memberId,
      role: 'member',
      createdAt: now,
      updatedAt: now
    });

    await expect(assertWorkspaceAccess('not-an-object-id', String(memberId))).rejects.toThrow(
      'Invalid workspace ID format'
    );

    await expect(
      assertWorkspaceAccess(String(new Types.ObjectId()), String(memberId))
    ).rejects.toThrow('Workspace not found');

    await expect(assertWorkspaceAccess(String(workspaceId), String(outsiderId))).rejects.toThrow(
      'You do not have access to this workspace'
    );

    await expect(
      assertWorkspaceAccess(
        String(workspaceId),
        String(memberId),
        WORKSPACE_PERMISSIONS.MANAGE_SETTINGS
      )
    ).rejects.toThrow('You do not have sufficient permissions for this action');

    const allowed = await assertWorkspaceAccess(
      String(workspaceId),
      String(memberId),
      WORKSPACE_PERMISSIONS.EDIT_CONTENT
    );
    expect(allowed.membership.role).toBe('member');
  });
});
