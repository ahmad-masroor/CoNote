import type { Block, BlockOperation, ServerBlockApplied, ServerBlockRejected } from '@conote/contracts';
import type { Server, Socket } from 'socket.io';
import { AppError } from '../../../middleware/errorHandler.js';
import {
  createBlock,
  moveBlock,
  softDeleteBlockWithSnapshot,
  updateBlock
} from '../../blocks/blocks.service.js';
import type { OpIdCache } from '../opIdCache.js';
import type { AuthenticatedSocketData } from '../realtime.auth.js';
import { parseSocketBlockOperation } from '../realtime.schema.js';
import { pageRoom } from './rooms.handler.js';

type AckCallback = (response: Record<string, unknown>) => void;

export type CachedOpResult =
  | { ok: true; applied: ServerBlockApplied & { opType: BlockOperation['type'] } }
  | { ok: false; rejected: ServerBlockRejected };

function mapErrorToRejectionReason(error: AppError): ServerBlockRejected['reason'] {
  if (error.code === 'VERSION_CONFLICT') return 'VERSION_CONFLICT';
  if (error.code === 'FORBIDDEN' || error.code === 'INSUFFICIENT_PERMISSIONS') {
    return 'PERMISSION_DENIED';
  }
  if (error.code === 'BLOCK_NOT_FOUND' || error.code === 'PAGE_NOT_FOUND') {
    return 'NOT_FOUND';
  }
  return 'INVALID_OPERATION';
}

function extractConflictDetails(error: AppError): {
  currentVersion?: number;
  currentBlock?: Block;
} {
  if (
    typeof error.details === 'object' &&
    error.details !== null &&
    'currentVersion' in error.details &&
    'currentBlock' in error.details
  ) {
    const details = error.details as { currentVersion?: number; currentBlock?: Block };
    return {
      currentVersion: details.currentVersion,
      currentBlock: details.currentBlock
    };
  }
  return {};
}

export function registerBlockHandlers(
  io: Server,
  socket: Socket,
  opIdCache: OpIdCache<CachedOpResult>,
  guardEvent: (fn: (...args: unknown[]) => Promise<void> | void) => (...args: unknown[]) => void
): void {
  const data = socket.data as AuthenticatedSocketData;

  socket.on(
    'client:block_op',
    guardEvent(async (rawPayload: unknown, ack?: unknown) => {
      const reply = typeof ack === 'function' ? (ack as AckCallback) : undefined;

      let op: BlockOperation;
      try {
        op = parseSocketBlockOperation(rawPayload, socket.id);
      } catch (error) {
        const raw = typeof rawPayload === 'object' && rawPayload !== null ? (rawPayload as Record<string, unknown>) : {};
        const rejected: ServerBlockRejected = {
          opId: typeof raw.opId === 'string' ? raw.opId : '00000000-0000-4000-8000-000000000000',
          blockId:
            typeof raw.blockId === 'string' ? raw.blockId : '00000000-0000-4000-8000-000000000000',
          reason: 'INVALID_OPERATION',
          message: error instanceof Error ? error.message : 'Invalid block operation payload'
        };
        socket.emit('server:block_rejected', rejected);
        reply?.({ ok: false, ...rejected });
        return;
      }

      const joinedWorkspace = data.pageWorkspaces.get(op.pageId);
      if (!socket.rooms.has(pageRoom(op.pageId)) || joinedWorkspace !== op.workspaceId) {
        const rejected: ServerBlockRejected = {
          opId: op.opId,
          blockId: op.blockId,
          reason: 'PERMISSION_DENIED',
          message: 'Socket must join the authorized page room before mutating blocks'
        };
        socket.emit('server:block_rejected', rejected);
        reply?.({ ok: false, ...rejected });
        return;
      }

      const cacheKey = `${op.pageId}:${op.opId}`;
      const cached = opIdCache.get(cacheKey);
      if (cached) {
        if (cached.ok) {
          socket.emit('server:block_applied', cached.applied);
          reply?.({ ok: true, ...cached.applied });
        } else {
          socket.emit('server:block_rejected', cached.rejected);
          reply?.({ ok: false, ...cached.rejected });
        }
        return;
      }

      try {
        let appliedBlock: Block;

        if (op.type === 'insert') {
          if (!op.payload.type) {
            throw new AppError('Insert block operation requires payload.type', 400, 'VALIDATION_ERROR');
          }
          appliedBlock = await createBlock(
            op.pageId,
            data.user.userId,
            {
              id: op.blockId,
              type: op.payload.type,
              content: op.payload.content ?? '',
              properties: op.payload.properties ?? {},
              ...(op.payload.orderKey !== undefined ? { orderKey: op.payload.orderKey } : {})
            },
            { emitRealtime: false }
          );
        } else if (op.type === 'update') {
          if (
            op.payload.type === undefined &&
            op.payload.content === undefined &&
            op.payload.properties === undefined
          ) {
            throw new AppError(
              'Update block operation requires type, content, or properties',
              400,
              'VALIDATION_ERROR'
            );
          }
          appliedBlock = await updateBlock(
            op.blockId,
            data.user.userId,
            {
              expectedVersion: op.expectedVersion,
              ...(op.payload.type !== undefined ? { type: op.payload.type } : {}),
              ...(op.payload.content !== undefined ? { content: op.payload.content } : {}),
              ...(op.payload.properties !== undefined ? { properties: op.payload.properties } : {})
            },
            { emitRealtime: false }
          );
        } else if (op.type === 'move') {
          if (op.payload.orderKey === undefined) {
            throw new AppError('Move block operation requires payload.orderKey', 400, 'VALIDATION_ERROR');
          }
          appliedBlock = await moveBlock(
            op.blockId,
            data.user.userId,
            {
              expectedVersion: op.expectedVersion,
              orderKey: op.payload.orderKey
            },
            { emitRealtime: false }
          );
        } else {
          const deletedResult = await softDeleteBlockWithSnapshot(
            op.blockId,
            data.user.userId,
            op.expectedVersion,
            { emitRealtime: false }
          );
          appliedBlock = deletedResult.block;
        }

        const applied: ServerBlockApplied & { opType: BlockOperation['type'] } = {
          opId: op.opId,
          block: appliedBlock,
          appliedVersion: appliedBlock.version,
          actorId: data.user.userId,
          opType: op.type
        };

        opIdCache.set(cacheKey, { ok: true, applied });
        io.to(pageRoom(op.pageId)).emit('server:block_applied', applied);
        reply?.({ ok: true, ...applied });
      } catch (error) {
        const appErr =
          error instanceof AppError
            ? error
            : new AppError('Failed to apply block operation', 500, 'INTERNAL_ERROR');
        const conflict = extractConflictDetails(appErr);
        const rejected: ServerBlockRejected = {
          opId: op.opId,
          blockId: op.blockId,
          reason: mapErrorToRejectionReason(appErr),
          ...(conflict.currentBlock ? { currentBlock: conflict.currentBlock } : {}),
          ...(conflict.currentVersion !== undefined
            ? { currentVersion: conflict.currentVersion }
            : {}),
          message: appErr.message
        };

        opIdCache.set(cacheKey, { ok: false, rejected });
        socket.emit('server:block_rejected', rejected);
        reply?.({ ok: false, ...rejected });
      }
    })
  );
}
