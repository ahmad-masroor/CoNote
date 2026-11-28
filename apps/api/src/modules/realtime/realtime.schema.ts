import { z } from 'zod';
import {
  BlockOperationSchema,
  CursorMovePayloadSchema,
  JoinPagePayloadSchema,
  LeavePagePayloadSchema,
  type BlockOperation
} from '@conote/contracts';
import { MAX_BLOCK_CONTENT_LENGTH, MAX_BLOCK_PROPERTIES_BYTES } from '../blocks/blocks.schema.js';
import { isValidOrderKey } from '../blocks/fractionalOrder.js';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKey(value: unknown, seen = new Set<unknown>()): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKey(item, seen));
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKey((value as Record<string, unknown>)[key], seen)) return true;
  }
  return false;
}

export const SocketJoinPageSchema = JoinPagePayloadSchema.extend({
  pageId: z.string().regex(OBJECT_ID_REGEX, 'Invalid pageId format'),
  workspaceId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspaceId format')
}).strict();

export const SocketLeavePageSchema = LeavePagePayloadSchema.extend({
  pageId: z.string().regex(OBJECT_ID_REGEX, 'Invalid pageId format')
}).strict();

export const SocketWorkspaceRoomSchema = z
  .object({
    workspaceId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspaceId format')
  })
  .strict();

export const SocketCursorMoveSchema = CursorMovePayloadSchema.extend({
  pageId: z.string().regex(OBJECT_ID_REGEX, 'Invalid pageId format')
}).strict();

export const SocketReauthSchema = z
  .object({
    token: z.string().trim().min(1, 'Access token is required').max(4096)
  })
  .strict();

export function parseSocketBlockOperation(raw: unknown, socketId: string): BlockOperation {
  if (typeof raw === 'object' && raw !== null) {
    const maybePayload = (raw as { payload?: unknown }).payload;
    if (typeof maybePayload === 'object' && maybePayload !== null) {
      const maybeProps = (maybePayload as { properties?: unknown }).properties;
      if (hasForbiddenKey(maybeProps)) {
        throw new Error('Disallowed property key in block operation');
      }
      if (maybeProps !== undefined) {
        const bytes = Buffer.byteLength(JSON.stringify(maybeProps), 'utf8');
        if (bytes > MAX_BLOCK_PROPERTIES_BYTES) {
          throw new Error(`Block properties exceed ${MAX_BLOCK_PROPERTIES_BYTES} bytes`);
        }
      }
    }
  }

  const normalized =
    typeof raw === 'object' && raw !== null && !('clientId' in raw)
      ? { ...(raw as Record<string, unknown>), clientId: socketId }
      : raw;

  const parsed = BlockOperationSchema.parse(normalized);

  if (!OBJECT_ID_REGEX.test(parsed.pageId) || !OBJECT_ID_REGEX.test(parsed.workspaceId)) {
    throw new Error('Invalid pageId or workspaceId format');
  }

  if (parsed.payload.content !== undefined && parsed.payload.content.length > MAX_BLOCK_CONTENT_LENGTH) {
    throw new Error(`Block content exceeds ${MAX_BLOCK_CONTENT_LENGTH} characters`);
  }

  if (parsed.payload.orderKey !== undefined && !isValidOrderKey(parsed.payload.orderKey)) {
    throw new Error('Invalid orderKey format');
  }

  return parsed;
}
