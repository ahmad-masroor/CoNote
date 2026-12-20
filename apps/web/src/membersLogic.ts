import type { WorkspaceRole } from '@conote/contracts';

export function canChangeMemberRole(
  actorRole: WorkspaceRole | undefined,
  targetRole: WorkspaceRole,
  actorUserId: string,
  targetUserId: string,
  archived: boolean
): boolean {
  if (archived || targetRole === 'owner' || actorUserId === targetUserId) return false;
  if (actorRole === 'owner') return true;
  return actorRole === 'admin' && targetRole !== 'admin';
}

export function canRemoveMember(
  actorRole: WorkspaceRole | undefined,
  targetRole: WorkspaceRole,
  actorUserId: string,
  targetUserId: string,
  archived: boolean
): boolean {
  if (archived || targetRole === 'owner') return false;
  if (actorUserId === targetUserId) return true;
  if (actorRole === 'owner') return true;
  return actorRole === 'admin' && targetRole !== 'admin';
}

export function roleChoices(actorRole: WorkspaceRole): Exclude<WorkspaceRole, 'owner'>[] {
  return actorRole === 'owner' ? ['admin', 'member', 'guest'] : ['member', 'guest'];
}
