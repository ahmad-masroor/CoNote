import { z } from 'zod';
import { BlockOperationSchema, BlockSchema } from './blocks.js';

export const UserPresenceSchema = z.object({
  userId: z.string(),
  name: z.string(),
  color: z.string(),
  activeBlockId: z.string().uuid().nullable().optional(),
  cursorOffset: z.number().int().nonnegative().nullable().optional(),
  lastSeenAt: z.string().datetime()
});

export type UserPresence = z.infer<typeof UserPresenceSchema>;

export const JoinPagePayloadSchema = z.object({
  pageId: z.string(),
  workspaceId: z.string()
});

export type JoinPagePayload = z.infer<typeof JoinPagePayloadSchema>;

export const LeavePagePayloadSchema = z.object({
  pageId: z.string()
});

export type LeavePagePayload = z.infer<typeof LeavePagePayloadSchema>;

export const CursorMovePayloadSchema = z.object({
  pageId: z.string(),
  blockId: z.string().uuid().nullable(),
  cursorOffset: z.number().int().nonnegative().nullable()
});

export type CursorMovePayload = z.infer<typeof CursorMovePayloadSchema>;

export const ServerBlockAppliedSchema = z.object({
  opId: z.string().uuid(),
  block: BlockSchema,
  appliedVersion: z.number().int().positive(),
  actorId: z.string()
});

export type ServerBlockApplied = z.infer<typeof ServerBlockAppliedSchema>;

export const ServerBlockRejectedSchema = z.object({
  opId: z.string().uuid(),
  blockId: z.string().uuid(),
  reason: z.enum(['VERSION_CONFLICT', 'PERMISSION_DENIED', 'INVALID_OPERATION', 'NOT_FOUND']),
  currentBlock: BlockSchema.optional(),
  currentVersion: z.number().int().nonnegative().optional(),
  message: stringFallback()
});

function stringFallback() {
  return z.string();
}

export type ServerBlockRejected = z.infer<typeof ServerBlockRejectedSchema>;

export const PermissionRevokedReasonSchema = z.enum([
  'ROLE_REVOKED',
  'REMOVED_FROM_WORKSPACE',
  'WORKSPACE_ARCHIVED',
  'PAGE_DELETED'
]);

export type PermissionRevokedReason = z.infer<typeof PermissionRevokedReasonSchema>;

export const ServerPermissionRevokedSchema = z.object({
  pageId: z.string().optional(),
  workspaceId: z.string(),
  reason: PermissionRevokedReasonSchema
});

export type ServerPermissionRevoked = z.infer<typeof ServerPermissionRevokedSchema>;

export const YjsTicketResponseSchema = z.object({
  ticket: z.string().min(16).max(256),
  expiresAt: z.string().datetime()
});

export type YjsTicketResponse = z.infer<typeof YjsTicketResponseSchema>;
