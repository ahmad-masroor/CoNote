import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKSPACE_PERMISSIONS } from './permissions.constants.js';
import {
  assertPageAccess,
  assertWorkspaceAccess,
  hasMinimumWorkspaceRole
} from './permissions.service.js';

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
  }>,
  pages: [] as Array<{
    _id: Types.ObjectId;
    workspaceId: Types.ObjectId;
    parentPageId: Types.ObjectId | null;
    title: string;
    orderIndex: number;
    isDeleted: boolean;
    deletedAt: Date | null;
    createdBy: Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
  }>
}));

vi.mock('../pages/pages.model.js', () => ({
  PageModel: {
    findById: (id: string) => ({
      lean: () => ({
        exec: async () => stores.pages.find((p) => String(p._id) === String(id)) ?? null
      })
    })
  }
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
    stores.pages.length = 0;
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

  it('enforces page RBAC, archived workspace, and deleted page rules in assertPageAccess', async () => {
    const workspaceId = new Types.ObjectId();
    const pageId = new Types.ObjectId();
    const memberId = new Types.ObjectId();
    const guestId = new Types.ObjectId();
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

    stores.memberships.push(
      {
        _id: new Types.ObjectId(),
        workspaceId,
        userId: memberId,
        role: 'member',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: new Types.ObjectId(),
        workspaceId,
        userId: guestId,
        role: 'guest',
        createdAt: now,
        updatedAt: now
      }
    );

    stores.pages.push({
      _id: pageId,
      workspaceId,
      parentPageId: null,
      title: 'Specs',
      orderIndex: 0,
      isDeleted: false,
      deletedAt: null,
      createdBy: memberId,
      createdAt: now,
      updatedAt: now
    });

    await expect(assertPageAccess('bad-id', String(memberId))).rejects.toThrow(
      'Invalid page ID format'
    );
    await expect(
      assertPageAccess(String(new Types.ObjectId()), String(memberId))
    ).rejects.toThrow('Page not found');
    await expect(assertPageAccess(String(pageId), String(outsiderId))).rejects.toThrow(
      'You do not have access to this workspace'
    );

    // Guest can read, cannot edit
    const guestRead = await assertPageAccess(
      String(pageId),
      String(guestId),
      WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
    );
    expect(guestRead.membership.role).toBe('guest');

    await expect(
      assertPageAccess(String(pageId), String(guestId), WORKSPACE_PERMISSIONS.EDIT_CONTENT)
    ).rejects.toThrow('You do not have sufficient permissions for this action');

    // Deleted page rules
    stores.pages[0].isDeleted = true;
    await expect(
      assertPageAccess(String(pageId), String(memberId), WORKSPACE_PERMISSIONS.VIEW_WORKSPACE)
    ).rejects.toThrow('Page not found');
    await expect(
      assertPageAccess(String(pageId), String(memberId), WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
        deletedPageBehavior: 'bad_request'
      })
    ).rejects.toThrow('Cannot modify a deleted page');

    // Archived workspace rules
    stores.pages[0].isDeleted = false;
    stores.workspaces[0].isArchived = true;
    await expect(
      assertPageAccess(String(pageId), String(memberId), WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
        requireActiveWorkspace: true
      })
    ).rejects.toThrow('Cannot modify content in an archived workspace');
  });
});
