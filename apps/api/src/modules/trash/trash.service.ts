import type {
  EmptyTrashResult,
  ListTrashQuery,
  PaginationMeta,
  PermanentDeletePageResult,
  TrashPageItem,
  TrashPurgeCounts
} from '@conote/contracts';
import {
  TRASH_PURGE_BATCH_SIZE,
  TRASH_PURGE_MAX_BATCHES,
  TRASH_RETENTION_DAYS
} from '@conote/contracts';
import mongoose from 'mongoose';
import { logger } from '../../lib/logger.js';
import { purgeTrashedDatabases } from '../databases/databases.service.js';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockBatchReceiptModel } from '../blocks/blockBatchReceipt.model.js';
import { BlockModel } from '../blocks/blocks.model.js';
import { CommentModel } from '../comments/comments.model.js';
import { ImportRecordModel } from '../imports/imports.model.js';
import { ChatImportRecordModel } from '../integrations/chatImportRecord.model.js';
import { NotificationModel } from '../notifications/notifications.model.js';
import { PageModel, toPageDto, type PageLean } from '../pages/pages.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { ShareLinkModel } from '../sharing/sharing.model.js';
import { VersionSnapshotModel } from '../versions/versions.model.js';

const EMPTY_TRASH_MAX_BATCHES = 20;

function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages
  };
}

async function deletePageData(
  workspaceId: string,
  pageIds: string[]
): Promise<TrashPurgeCounts> {
  if (pageIds.length === 0) return { deletedPages: 0, deletedBlocks: 0 };
  const workspaceObjectId = new mongoose.Types.ObjectId(workspaceId);
  const pageObjectIds = pageIds.map((id) => new mongoose.Types.ObjectId(id));
  const pageFilter = { pageId: { $in: pageObjectIds }, workspaceId: workspaceObjectId };

  const [pageResult, blockResult] = await Promise.all([
    PageModel.deleteMany({ _id: { $in: pageObjectIds }, workspaceId: workspaceObjectId }).exec(),
    BlockModel.deleteMany(pageFilter).exec(),
    CommentModel.deleteMany(pageFilter).exec(),
    ShareLinkModel.deleteMany(pageFilter).exec(),
    VersionSnapshotModel.deleteMany(pageFilter).exec(),
    NotificationModel.deleteMany(pageFilter).exec(),
    ImportRecordModel.deleteMany(pageFilter).exec(),
    ChatImportRecordModel.deleteMany(pageFilter).exec(),
    BlockBatchReceiptModel.deleteMany(pageFilter).exec()
  ]);

  return {
    deletedPages: pageResult.deletedCount ?? 0,
    deletedBlocks: blockResult.deletedCount ?? 0
  };
}

async function collectSubtreeIds(workspaceId: string, rootId: string): Promise<string[]> {
  const pages = await PageModel.find({ workspaceId })
    .select('_id parentPageId')
    .lean<Array<{ _id: mongoose.Types.ObjectId; parentPageId?: mongoose.Types.ObjectId | null }>>()
    .exec();

  const childrenByParent = new Map<string, string[]>();
  for (const page of pages) {
    if (!page.parentPageId) continue;
    const parentId = String(page.parentPageId);
    const list = childrenByParent.get(parentId) ?? [];
    list.push(String(page._id));
    childrenByParent.set(parentId, list);
  }

  const result: string[] = [];
  const queue = [rootId];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    result.push(current);
    queue.push(...(childrenByParent.get(current) ?? []));
  }
  return result;
}

function emitTrashUpdated(workspaceId: string): void {
  getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:trash_updated', { workspaceId });
}

export async function purgeExpiredTrash(
  workspaceId: string,
  now = new Date()
): Promise<{ deletedPages: number; deletedBlocks: number; hasMore: boolean }> {
  const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  await purgeTrashedDatabases(workspaceId, cutoff);
  let deletedPages = 0;
  let deletedBlocks = 0;
  let batches = 0;

  while (batches < TRASH_PURGE_MAX_BATCHES) {
    const expired = await PageModel.find({
      workspaceId,
      isDeleted: true,
      deletedAt: { $lte: cutoff }
    })
      .sort({ deletedAt: 1, _id: 1 })
      .limit(TRASH_PURGE_BATCH_SIZE)
      .select('_id')
      .lean<Array<{ _id: mongoose.Types.ObjectId | string }>>()
      .exec();

    if (expired.length === 0) break;
    const counts = await deletePageData(
      workspaceId,
      expired.map((page) => String(page._id))
    );
    deletedPages += counts.deletedPages;
    deletedBlocks += counts.deletedBlocks;
    batches += 1;
    if (expired.length < TRASH_PURGE_BATCH_SIZE) break;
  }

  const remaining = await PageModel.exists({
    workspaceId,
    isDeleted: true,
    deletedAt: { $lte: cutoff }
  }).exec();

  return { deletedPages, deletedBlocks, hasMore: Boolean(remaining) };
}

export async function listTrashForUser(
  workspaceId: string,
  userId: string,
  query: ListTrashQuery
): Promise<{ items: TrashPageItem[]; meta: PaginationMeta }> {
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  try {
    const purged = await purgeExpiredTrash(workspaceId);
    if (purged.deletedPages > 0) emitTrashUpdated(workspaceId);
  } catch (error) {
    logger.warn('Lazy trash purge failed', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error)
    });
  }

  const deletedPages = await PageModel.find({ workspaceId, isDeleted: true })
    .sort({ deletedAt: -1, _id: 1 })
    .lean<PageLean[]>()
    .exec();

  const deletedById = new Map(deletedPages.map((page) => [String(page._id), page]));
  const childrenByParent = new Map<string, string[]>();
  for (const page of deletedPages) {
    if (!page.parentPageId) continue;
    const parentId = String(page.parentPageId);
    const list = childrenByParent.get(parentId) ?? [];
    list.push(String(page._id));
    childrenByParent.set(parentId, list);
  }

  function countDescendants(pageId: string): number {
    let count = 0;
    const queue = [...(childrenByParent.get(pageId) ?? [])];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      count += 1;
      queue.push(...(childrenByParent.get(current) ?? []));
    }
    return count;
  }

  const roots = deletedPages.filter((page) => {
    const parentId = page.parentPageId ? String(page.parentPageId) : null;
    return !parentId || !deletedById.has(parentId);
  });

  const needle = query.q?.trim().toLowerCase() ?? '';
  const filtered = needle
    ? roots.filter((page) => page.title.toLowerCase().includes(needle))
    : roots;

  const total = filtered.length;
  const skip = (query.page - 1) * query.limit;
  const paged = filtered.slice(skip, skip + query.limit);

  const items: TrashPageItem[] = paged.map((page) => ({
    ...toPageDto(page),
    descendantCount: countDescendants(String(page._id))
  }));

  return {
    items,
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}

export async function permanentlyDeletePageForUser(
  pageId: string,
  userId: string
): Promise<PermanentDeletePageResult> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }
  const page = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!page) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }
  const workspaceId = String(page.workspaceId);
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.MANAGE_SETTINGS);
  if (!page.isDeleted) {
    throw new AppError('Page is not in trash', 400, 'PAGE_NOT_DELETED');
  }

  const ids = await collectSubtreeIds(workspaceId, pageId);
  const counts = await deletePageData(workspaceId, ids);
  emitTrashUpdated(workspaceId);
  return {
    deleted: true,
    pageId,
    ...counts
  };
}

export async function emptyTrashForUser(
  workspaceId: string,
  userId: string
): Promise<EmptyTrashResult> {
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.MANAGE_SETTINGS);

  let deletedPages = 0;
  let deletedBlocks = 0;
  let batches = 0;

  while (batches < EMPTY_TRASH_MAX_BATCHES) {
    const deleted = await PageModel.find({ workspaceId, isDeleted: true })
      .sort({ deletedAt: 1, _id: 1 })
      .limit(TRASH_PURGE_BATCH_SIZE)
      .select('_id')
      .lean<Array<{ _id: mongoose.Types.ObjectId | string }>>()
      .exec();
    if (deleted.length === 0) break;
    const counts = await deletePageData(
      workspaceId,
      deleted.map((page) => String(page._id))
    );
    deletedPages += counts.deletedPages;
    deletedBlocks += counts.deletedBlocks;
    batches += 1;
    if (deleted.length < TRASH_PURGE_BATCH_SIZE) break;
  }

  await purgeTrashedDatabases(workspaceId,new Date());
  const remaining = await PageModel.exists({ workspaceId, isDeleted: true }).exec();
  if (deletedPages > 0) emitTrashUpdated(workspaceId);
  return {
    deletedPages,
    deletedBlocks,
    hasMore: Boolean(remaining)
  };
}
