import type {
  Block,
  BlockOperationType,
  PermissionRevokedReason,
  ServerBlockApplied
} from '@conote/contracts';

export type { PermissionRevokedReason };

export type AccessRevocationTarget =
  | { type: 'workspace-user'; workspaceId: string; userId: string }
  | { type: 'workspace'; workspaceId: string }
  | { type: 'page'; pageId: string }
  | { type: 'user'; userId: string }
  | { type: 'session'; sessionId: string };

export interface BlockAppliedBroadcast extends ServerBlockApplied {
  pageId: string;
  opType?: BlockOperationType;
}

export interface RealtimeBroadcaster {
  emitBlockApplied(event: BlockAppliedBroadcast): void;
  emitPageEvent(pageId: string, eventName: string, payload: unknown): void;
  emitWorkspaceEvent(workspaceId: string, eventName: string, payload: unknown): void;
  emitToUser(userId: string, eventName: string, payload: unknown): void;
  evictWorkspaceUser(
    workspaceId: string,
    userId: string,
    reason: PermissionRevokedReason
  ): Promise<void> | void;
  evictWorkspace(workspaceId: string, reason: PermissionRevokedReason): Promise<void> | void;
  evictPage(pageId: string, workspaceId: string, reason: PermissionRevokedReason): Promise<void> | void;
  disconnectUser(userId: string, reason?: string): Promise<void> | void;
  disconnectSession(sessionId: string, reason?: string): Promise<void> | void;
}

export interface BlockMutationEventInput {
  pageId: string;
  opId: string;
  block: Block;
  appliedVersion: number;
  actorId: string;
  opType?: BlockOperationType;
}

const noopBroadcaster: RealtimeBroadcaster = {
  emitBlockApplied: () => undefined,
  emitPageEvent: () => undefined,
  emitWorkspaceEvent: () => undefined,
  emitToUser: () => undefined,
  evictWorkspaceUser: () => undefined,
  evictWorkspace: () => undefined,
  evictPage: () => undefined,
  disconnectUser: () => undefined,
  disconnectSession: () => undefined
};

let activeBroadcaster: RealtimeBroadcaster = noopBroadcaster;

export function setRealtimeBroadcaster(broadcaster: RealtimeBroadcaster): void {
  activeBroadcaster = broadcaster;
}

export function resetRealtimeBroadcaster(): void {
  activeBroadcaster = noopBroadcaster;
}

export function getRealtimeBroadcaster(): RealtimeBroadcaster {
  return activeBroadcaster;
}
