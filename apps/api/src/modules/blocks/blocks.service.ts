import { randomUUID } from 'node:crypto';
import type { Block } from '@conote/contracts';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../middleware/errorHandler.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { createAutoSnapshotIfDue } from '../versions/versions.service.js';
import { BlockModel, toBlockDto, type BlockLean } from './blocks.model.js';

export interface BlockMutationRealtimeOptions {
  emitRealtime?: boolean;
  opId?: string;
}
import type { CreateBlockBody, MoveBlockBody, UpdateBlockBody } from './blocks.schema.js';
import {
  generateOrderKeyBetween,
  generateRebalancedOrderKeys,
  InvalidOrderKeyError,
  OrderKeyExhaustedError
} from './fractionalOrder.js';

async function triggerAutoSnapshot(pageId: string, workspaceId: string, userId: string): Promise<void> {
  try {
    await createAutoSnapshotIfDue(pageId, workspaceId, userId);
  } catch (error) {
    logger.warn('Auto-snapshot failed after block mutation', {
      pageId,
      workspaceId,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function throwVersionConflict(current: BlockLean, expectedVersion: number): never {
  throw new AppError(
    `Block version conflict: expected version ${expectedVersion}, current version is ${current.version}`,
    409,
    'VERSION_CONFLICT',
    {
      currentVersion: current.version,
      currentBlock: toBlockDto(current)
    }
  );
}

async function resolveBoundsFromNeighbors(
  activeBlocks: BlockLean[],
  afterBlockId?: string | null,
  beforeBlockId?: string | null
): Promise<{ beforeKey: string | null; afterKey: string | null }> {
  if (afterBlockId === undefined && beforeBlockId === undefined) {
    const last = activeBlocks[activeBlocks.length - 1];
    return {
      beforeKey: last ? last.orderKey : null,
      afterKey: null
    };
  }

  let afterIndex = -1;
  let beforeIndex = -1;

  if (afterBlockId !== undefined && afterBlockId !== null) {
    afterIndex = activeBlocks.findIndex((b) => String(b._id) === afterBlockId);
    if (afterIndex === -1) {
      throw new AppError('Reference afterBlockId not found on this page', 404, 'BLOCK_NOT_FOUND');
    }
  }

  if (beforeBlockId !== undefined && beforeBlockId !== null) {
    beforeIndex = activeBlocks.findIndex((b) => String(b._id) === beforeBlockId);
    if (beforeIndex === -1) {
      throw new AppError('Reference beforeBlockId not found on this page', 404, 'BLOCK_NOT_FOUND');
    }
  }

  if (afterIndex !== -1 && beforeIndex !== -1) {
    if (afterIndex >= beforeIndex) {
      throw new AppError(
        'afterBlockId must precede beforeBlockId in page order',
        400,
        'INVALID_ORDER_NEIGHBORS'
      );
    }
    return {
      beforeKey: activeBlocks[afterIndex].orderKey,
      afterKey: activeBlocks[beforeIndex].orderKey
    };
  }

  if (afterIndex !== -1) {
    const next = activeBlocks[afterIndex + 1];
    return {
      beforeKey: activeBlocks[afterIndex].orderKey,
      afterKey: next ? next.orderKey : null
    };
  }

  if (beforeIndex !== -1) {
    const prev = activeBlocks[beforeIndex - 1];
    return {
      beforeKey: prev ? prev.orderKey : null,
      afterKey: activeBlocks[beforeIndex].orderKey
    };
  }

  // Explicit null neighbor(s) with no concrete ID means insert at start if beforeBlockId was omitted/null
  // or append if afterBlockId was null.
  if (afterBlockId === null) {
    const first = activeBlocks[0];
    return {
      beforeKey: null,
      afterKey: first ? first.orderKey : null
    };
  }

  const last = activeBlocks[activeBlocks.length - 1];
  return {
    beforeKey: last ? last.orderKey : null,
    afterKey: null
  };
}

/**
 * Re-spaces orderKeys evenly across active blocks on a page when key precision
 * is exhausted. Keeps block versions unchanged because logical order/content is preserved.
 */
async function rebalancePageOrderKeys(pageId: string): Promise<BlockLean[]> {
  const blocks = await BlockModel.find({ pageId, isDeleted: false })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  if (blocks.length === 0) return blocks;

  const freshKeys = generateRebalancedOrderKeys(blocks.length);
  const ops: Array<{
    updateOne: {
      filter: { _id: string; pageId: string; isDeleted: false };
      update: { $set: { orderKey: string } };
    };
  }> = [];

  const updatedBlocks = blocks.map((block, index) => {
    const nextKey = freshKeys[index];
    if (block.orderKey !== nextKey) {
      ops.push({
        updateOne: {
          filter: { _id: String(block._id), pageId, isDeleted: false },
          update: { $set: { orderKey: nextKey } }
        }
      });
    }
    return { ...block, orderKey: nextKey };
  });

  if (ops.length > 0 && typeof BlockModel.bulkWrite === 'function') {
    await BlockModel.bulkWrite(ops);
  } else {
    for (const op of ops) {
      await BlockModel.updateOne(op.updateOne.filter, op.updateOne.update).exec();
    }
  }

  return updatedBlocks;
}

async function computeNextOrderKey(
  pageId: string,
  options: {
    excludeBlockId?: string;
    afterBlockId?: string | null;
    beforeBlockId?: string | null;
  }
): Promise<string> {
  let activeBlocks = await BlockModel.find({ pageId, isDeleted: false })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  if (options.excludeBlockId) {
    activeBlocks = activeBlocks.filter((b) => String(b._id) !== options.excludeBlockId);
  }

  const { beforeKey, afterKey } = await resolveBoundsFromNeighbors(
    activeBlocks,
    options.afterBlockId,
    options.beforeBlockId
  );

  try {
    return generateOrderKeyBetween(beforeKey, afterKey);
  } catch (error) {
    if (error instanceof OrderKeyExhaustedError) {
      const rebalanced = await rebalancePageOrderKeys(pageId);
      const filtered = options.excludeBlockId
        ? rebalanced.filter((b) => String(b._id) !== options.excludeBlockId)
        : rebalanced;
      const bounds = await resolveBoundsFromNeighbors(
        filtered,
        options.afterBlockId,
        options.beforeBlockId
      );
      return generateOrderKeyBetween(bounds.beforeKey, bounds.afterKey);
    }
    if (error instanceof InvalidOrderKeyError) {
      throw new AppError(error.message, 400, 'INVALID_ORDER_KEY');
    }
    throw error;
  }
}

export async function listPageBlocks(pageId: string, userId: string): Promise<Block[]> {
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const blocks = await BlockModel.find({ pageId, isDeleted: false })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  return blocks.map(toBlockDto);
}

export async function createBlock(
  pageId: string,
  userId: string,
  input: CreateBlockBody,
  options?: BlockMutationRealtimeOptions
): Promise<Block> {
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  const orderKey =
    input.orderKey !== undefined
      ? input.orderKey
      : await computeNextOrderKey(pageId, {
          afterBlockId: input.afterBlockId,
          beforeBlockId: input.beforeBlockId
        });

  try {
    const created = await BlockModel.create({
      ...(input.id ? { _id: input.id } : {}),
      pageId,
      workspaceId: page.workspaceId,
      type: input.type,
      content: input.type === 'divider' ? '' : (input.content ?? ''),
      properties: input.properties ?? {},
      orderKey,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: userId,
      updatedBy: userId
    });

    const block = toBlockDto(created.toObject() as BlockLean);
    await triggerAutoSnapshot(pageId, String(page.workspaceId), userId);
    if (options?.emitRealtime !== false) {
      getRealtimeBroadcaster().emitBlockApplied({
        pageId,
        opId: options?.opId ?? `rest:${randomUUID()}`,
        block,
        appliedVersion: block.version,
        actorId: userId,
        opType: 'insert'
      });
    }
    return block;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError('A block with this ID already exists', 409, 'BLOCK_ALREADY_EXISTS');
    }
    throw error;
  }
}

export async function updateBlock(
  blockId: string,
  userId: string,
  input: UpdateBlockBody,
  options?: BlockMutationRealtimeOptions
): Promise<Block> {
  const existing = await BlockModel.findById(blockId).lean<BlockLean>().exec();
  if (!existing) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  const pageId = String(existing.pageId);
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  if (existing.isDeleted) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  const updateFields: Record<string, unknown> = {
    updatedBy: userId
  };
  if (input.type !== undefined) {
    updateFields.type = input.type;
    if (input.type === 'divider' && input.content === undefined) {
      updateFields.content = '';
    }
  }
  if (input.content !== undefined) {
    const effectiveType = input.type ?? existing.type;
    if (effectiveType === 'divider' && input.content !== '') {
      throw new AppError('Divider block content must be empty', 400, 'VALIDATION_ERROR');
    }
    updateFields.content = input.content;
  }
  if (input.properties !== undefined) {
    updateFields.properties = input.properties;
  }

  const updated = await BlockModel.findOneAndUpdate(
    {
      _id: blockId,
      pageId: existing.pageId,
      workspaceId: existing.workspaceId,
      isDeleted: false,
      version: input.expectedVersion
    },
    {
      $set: updateFields,
      $inc: { version: 1 }
    },
    { returnDocument: 'after', runValidators: true }
  )
    .lean<BlockLean>()
    .exec();

  if (!updated) {
    const current = await BlockModel.findById(blockId).lean<BlockLean>().exec();
    if (!current || current.isDeleted) {
      throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
    }
    throwVersionConflict(current, input.expectedVersion);
  }

  const block = toBlockDto(updated);
  await triggerAutoSnapshot(pageId, String(existing.workspaceId), userId);
  if (options?.emitRealtime !== false) {
    getRealtimeBroadcaster().emitBlockApplied({
      pageId,
      opId: options?.opId ?? `rest:${randomUUID()}`,
      block,
      appliedVersion: block.version,
      actorId: userId,
      opType: 'update'
    });
  }
  return block;
}

export async function moveBlock(
  blockId: string,
  userId: string,
  input: MoveBlockBody,
  options?: BlockMutationRealtimeOptions
): Promise<Block> {
  const existing = await BlockModel.findById(blockId).lean<BlockLean>().exec();
  if (!existing) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  const pageId = String(existing.pageId);
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  if (existing.isDeleted) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  if (input.afterBlockId === blockId || input.beforeBlockId === blockId) {
    throw new AppError(
      'Cannot move a block relative to itself',
      400,
      'INVALID_ORDER_NEIGHBORS'
    );
  }

  if (existing.version !== input.expectedVersion) {
    throwVersionConflict(existing, input.expectedVersion);
  }

  const targetOrderKey =
    input.orderKey !== undefined
      ? input.orderKey
      : await computeNextOrderKey(pageId, {
          excludeBlockId: blockId,
          afterBlockId: input.afterBlockId,
          beforeBlockId: input.beforeBlockId
        });

  const updated = await BlockModel.findOneAndUpdate(
    {
      _id: blockId,
      pageId: existing.pageId,
      workspaceId: existing.workspaceId,
      isDeleted: false,
      version: input.expectedVersion
    },
    {
      $set: {
        orderKey: targetOrderKey,
        updatedBy: userId
      },
      $inc: { version: 1 }
    },
    { returnDocument: 'after', runValidators: true }
  )
    .lean<BlockLean>()
    .exec();

  if (!updated) {
    const current = await BlockModel.findById(blockId).lean<BlockLean>().exec();
    if (!current || current.isDeleted) {
      throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
    }
    throwVersionConflict(current, input.expectedVersion);
  }

  const block = toBlockDto(updated);
  await triggerAutoSnapshot(pageId, String(existing.workspaceId), userId);
  if (options?.emitRealtime !== false) {
    getRealtimeBroadcaster().emitBlockApplied({
      pageId,
      opId: options?.opId ?? `rest:${randomUUID()}`,
      block,
      appliedVersion: block.version,
      actorId: userId,
      opType: 'move'
    });
  }
  return block;
}

export async function softDeleteBlockWithSnapshot(
  blockId: string,
  userId: string,
  expectedVersion: number,
  options?: BlockMutationRealtimeOptions
): Promise<{ deleted: true; id: string; version: number; block: Block }> {
  const existing = await BlockModel.findById(blockId).lean<BlockLean>().exec();
  if (!existing) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  const pageId = String(existing.pageId);
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  if (existing.isDeleted) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  const updated = await BlockModel.findOneAndUpdate(
    {
      _id: blockId,
      pageId: existing.pageId,
      workspaceId: existing.workspaceId,
      isDeleted: false,
      version: expectedVersion
    },
    {
      $set: {
        isDeleted: true,
        deletedAt: new Date(),
        updatedBy: userId
      },
      $inc: { version: 1 }
    },
    { returnDocument: 'after' }
  )
    .lean<BlockLean>()
    .exec();

  if (!updated) {
    const current = await BlockModel.findById(blockId).lean<BlockLean>().exec();
    if (!current || current.isDeleted) {
      throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
    }
    throwVersionConflict(current, expectedVersion);
  }

  const block = toBlockDto(updated);
  await triggerAutoSnapshot(pageId, String(existing.workspaceId), userId);
  if (options?.emitRealtime !== false) {
    getRealtimeBroadcaster().emitBlockApplied({
      pageId,
      opId: options?.opId ?? `rest:${randomUUID()}`,
      block,
      appliedVersion: block.version,
      actorId: userId,
      opType: 'delete'
    });
  }

  return {
    deleted: true,
    id: blockId,
    version: updated.version,
    block
  };
}

export async function softDeleteBlock(
  blockId: string,
  userId: string,
  expectedVersion: number,
  options?: BlockMutationRealtimeOptions
): Promise<{ deleted: true; id: string; version: number }> {
  const result = await softDeleteBlockWithSnapshot(blockId, userId, expectedVersion, options);
  return {
    deleted: true,
    id: result.id,
    version: result.version
  };
}
