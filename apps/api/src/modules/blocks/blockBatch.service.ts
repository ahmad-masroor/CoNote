import { createHash, randomUUID } from 'node:crypto';
import type {
  BlockOperationType,
  PageBlockBatch,
  PageBlockBatchResult,
  PageBlockEdit,
  PageBlockEditingCapabilities
} from '@conote/contracts';
import mongoose, { type AnyBulkWriteOperation, type ClientSession } from 'mongoose';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../middleware/errorHandler.js';
import { PageModel } from '../pages/pages.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster, type BlockAppliedBroadcast } from '../realtime/realtime.broadcaster.js';
import { createAutoSnapshotIfDue } from '../versions/versions.service.js';
import { BlockBatchReceiptModel } from './blockBatchReceipt.model.js';
import { BlockModel, toBlockDto, type BlockLean } from './blocks.model.js';
import {
  generateOrderKeyBetween,
  InvalidOrderKeyError,
  ORDER_KEY_ALPHABET,
  OrderKeyExhaustedError
} from './fractionalOrder.js';

type BlockScope = { pageId: string; workspaceId: string };
type BlockPosition = Pick<BlockLean, '_id' | 'orderKey' | 'version'>;
type BatchWrite = AnyBulkWriteOperation<Omit<BlockLean, 'createdAt' | 'updatedAt'>>;

async function supportsAtomicEdits(): Promise<boolean> {
  const hello = await mongoose.connection.db?.admin().command({ hello: 1 });
  return typeof hello?.setName === 'string' || hello?.msg === 'isdbgrid';
}

function atomicEditsUnavailable(): AppError {
  return new AppError('Atomic block edits require a MongoDB replica set or sharded cluster', 503, 'ATOMIC_EDITS_UNAVAILABLE');
}

function versionConflict(): AppError {
  return new AppError('A block or its position has changed; reload the page and retry', 409, 'VERSION_CONFLICT');
}

export async function getPageBlockEditingCapabilities(
  pageId: string,
  userId: string
): Promise<PageBlockEditingCapabilities> {
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);
  return { atomicEdits: await supportsAtomicEdits() };
}

function placeEdits(order: BlockPosition[], edits: PageBlockEdit[]): void {
  for (const edit of edits) {
    if (edit.kind === 'update' && edit.afterBlockId === undefined) continue;

    const current = order.findIndex(block => block._id === edit.id);
    if (current !== -1) {
      if (edit.kind === 'insert' || edit.kind === 'restore') throw versionConflict();
      order.splice(current, 1);
    }
    if (edit.kind === 'delete') continue;

    const anchor = edit.afterBlockId === null ? -1 : order.findIndex(block => block._id === edit.afterBlockId);
    if (anchor === -1 && edit.afterBlockId !== null) throw versionConflict();

    const keyAtPosition = () => generateOrderKeyBetween(
      order[anchor]?.orderKey ?? null,
      order[anchor + 1]?.orderKey ?? null
    );
    let orderKey: string;
    try {
      orderKey = keyAtPosition();
    } catch (error) {
      // Legacy explicit keys can also leave two neighbors with the same key.
      if (!(error instanceof OrderKeyExhaustedError || error instanceof InvalidOrderKeyError)) throw error;

      // Leave at least one base-62 digit of space between evenly spaced keys.
      const base = ORDER_KEY_ALPHABET.length;
      let width = 1;
      let range = base;
      while (range < (order.length + 1) * base) {
        width += 1;
        range *= base;
      }
      const step = Math.floor(range / (order.length + 1));
      order.forEach((block, index) => {
        let value = (index + 1) * step;
        let key = '';
        for (let digit = 0; digit < width; digit += 1) {
          key = ORDER_KEY_ALPHABET[value % base] + key;
          value = Math.floor(value / base);
        }
        block.orderKey = key;
      });
      orderKey = keyAtPosition();
    }
    order.splice(anchor + 1, 0, {
      _id: edit.id,
      orderKey,
      version: edit.kind === 'insert' ? 1 : edit.expectedVersion + 1
    });
  }
}

async function writeEdits(scope: BlockScope, userId: string, edits: PageBlockEdit[], session: ClientSession) {
  const active = { ...scope, isDeleted: false };
  const structural = edits.some(edit => edit.kind !== 'update' || edit.afterBlockId !== undefined);
  const order = structural
    ? await BlockModel.find(active).select('_id orderKey version').sort({ orderKey: 1, _id: 1 })
        .session(session).lean<BlockPosition[]>().exec()
    : [];
  const originalKeys = new Map(order.map(block => [block._id, block.orderKey]));
  placeEdits(order, edits);
  const orderById = new Map(order.map(block => [block._id, block.orderKey]));
  const editedIds = new Set(edits.map(edit => edit.id));
  const rebalanced = order.filter(block => !editedIds.has(block._id) && originalKeys.get(block._id) !== block.orderKey);
  const now = new Date();

  const writes = edits.map<BatchWrite>(edit => {
    const orderKey = orderById.get(edit.id);
    if (edit.kind === 'insert') {
      return { insertOne: { document: {
        ...active,
        _id: edit.id,
        type: edit.type,
        content: edit.content,
        properties: edit.properties,
        orderKey: orderKey!,
        version: 1,
        createdBy: userId,
        updatedBy: userId
      } } };
    }

    const restoring = edit.kind === 'restore';
    const fields = edit.kind === 'delete'
      ? { isDeleted: true, deletedAt: now }
      : {
          type: edit.type,
          content: edit.content,
          properties: edit.properties,
          ...(orderKey !== undefined ? { orderKey } : {}),
          ...(restoring ? { isDeleted: false, deletedAt: null } : {})
        };
    return { updateOne: {
      filter: {
        ...scope,
        _id: edit.id,
        version: edit.expectedVersion,
        isDeleted: restoring,
        ...(restoring ? { deletedAt: { $ne: null }, updatedBy: userId } : {})
      },
      update: { $set: { ...fields, updatedBy: userId }, $inc: { version: 1 } }
    } };
  });

  for (const { _id, orderKey, version } of rebalanced) {
    writes.push({ updateOne: {
      filter: { ...active, _id, version },
      update: { $set: { orderKey } },
      timestamps: false
    } });
  }

  const insertCount = edits.filter(edit => edit.kind === 'insert').length;
  try {
    const written = await BlockModel.bulkWrite(writes, { session, ordered: true });
    if (written.insertedCount !== insertCount || written.matchedCount !== writes.length - insertCount) {
      throw versionConflict();
    }
  } catch (error) {
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000) throw versionConflict();
    throw error;
  }

  const saved = await BlockModel.find({ ...scope, _id: { $in: [...editedIds, ...rebalanced.map(block => block._id)] } })
    .session(session).lean<BlockLean[]>().exec();
  const byId = new Map(saved.map(block => [block._id, block]));
  const eventFor = (id: string, opType: BlockOperationType): BlockAppliedBroadcast => {
    const block = toBlockDto(byId.get(id)!);
    return { pageId: scope.pageId, opId: randomUUID(), opType, block, appliedVersion: block.version, actorId: userId };
  };
  const events = edits.map(edit => eventFor(edit.id, edit.kind === 'restore' ? 'insert' : edit.kind));
  const changes = events.map(({ block, opType }) => ({ id: block.id, version: block.version, deleted: opType === 'delete' }));
  for (const block of rebalanced) events.push(eventFor(block._id, 'move'));
  return { changes, events };
}

export async function applyPageBlockBatch(
  pageId: string,
  userId: string,
  batch: PageBlockBatch
): Promise<PageBlockBatchResult> {
  const roles = WORKSPACE_PERMISSIONS.EDIT_CONTENT;
  const access = { requireActiveWorkspace: true, deletedPageBehavior: 'bad_request' } as const;
  await assertPageAccess(pageId, userId, roles, access);
  if (!(await supportsAtomicEdits())) throw atomicEditsUnavailable();
  await Promise.all([BlockModel.init(), BlockBatchReceiptModel.init()]);

  const payloadHash = createHash('sha256').update(JSON.stringify(batch.edits, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const object = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));
  })).digest('hex');

  const session = await mongoose.startSession();
  const committed = await session.withTransaction(async () => {
    const { page } = await assertPageAccess(pageId, userId, roles, { ...access, session });
    const scope = { pageId: String(page._id), workspaceId: String(page.workspaceId) };
    const key = { ...scope, actorId: userId, batchId: batch.batchId.toLowerCase() };
    const receipt = await BlockBatchReceiptModel.findOne(key).session(session).lean().exec();
    if (receipt) {
      if (receipt.payloadHash !== payloadHash) {
        throw new AppError('This batch ID was already used with a different payload', 409, 'BATCH_ID_REUSED');
      }
      return { changes: receipt.changes };
    }

    // All first applications contend on this page, including when they only insert new blocks.
    const guarded = await PageModel.updateOne(
      { _id: scope.pageId, workspaceId: scope.workspaceId, isDeleted: false },
      { $inc: { blockEditRevision: 1 } },
      { session, timestamps: false }
    ).exec();
    if (guarded.matchedCount !== 1) throw versionConflict();

    const { changes, events } = await writeEdits(scope, userId, batch.edits, session);
    await new BlockBatchReceiptModel({ ...key, payloadHash, changes }).save({ session });
    return { changes, events, scope };
  }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } })
    .catch((error: unknown) => {
      if (error instanceof mongoose.mongo.MongoServerError && error.code === 20 &&
        error.message.includes('Transaction numbers are only allowed')) {
        throw atomicEditsUnavailable();
      }
      throw error;
    })
    .finally(() => session.endSession());

  if (committed.events) {
    const broadcaster = getRealtimeBroadcaster();
    for (const event of committed.events) broadcaster.emitBlockApplied(event);

    try {
      await createAutoSnapshotIfDue(committed.scope.pageId, committed.scope.workspaceId, userId);
    } catch (error) {
      logger.warn('Auto-snapshot failed after block batch', {
        ...committed.scope,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return { changes: committed.changes };
}
