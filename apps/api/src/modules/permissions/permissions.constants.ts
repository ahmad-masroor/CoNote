import type { WorkspaceRole } from '@conote/contracts';

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'member', 'guest'];

export const WORKSPACE_ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  guest: 10,
  member: 20,
  admin: 30,
  owner: 40
};

export const WORKSPACE_PERMISSIONS = {
  VIEW_WORKSPACE: ['owner', 'admin', 'member', 'guest'] as WorkspaceRole[],
  EDIT_CONTENT: ['owner', 'admin', 'member'] as WorkspaceRole[],
  MANAGE_SETTINGS: ['owner', 'admin'] as WorkspaceRole[],
  INVITE_MEMBERS: ['owner', 'admin'] as WorkspaceRole[],
  ARCHIVE_WORKSPACE: ['owner'] as WorkspaceRole[]
};
