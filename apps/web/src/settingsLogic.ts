import type { WorkspaceRole } from '@conote/contracts';

export function canEditWorkspaceSettings(role: WorkspaceRole | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function canArchiveWorkspace(role: WorkspaceRole | undefined): boolean {
  return role === 'owner';
}
