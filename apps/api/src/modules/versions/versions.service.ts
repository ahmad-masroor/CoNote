import { randomUUID } from 'node:crypto';
import type {
  Block,
  CreateVersionRequest,
  PaginationMeta,
  PaginationQuery,
  VersionSnapshotDetail,
  VersionSnapshotSummary
} from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, toBlockDto, type BlockLean } from '../blocks/blocks.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import {
  toVersionDetailDto,
  toVersionSummaryDto,
  VersionSnapshotModel,
  type VersionSnapshotLean
} from './versions.model.js';

export const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;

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

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export async function listPageVersions(
  pageId: string,
  userId: string,
  query: PaginationQuery
): Promise<{ items: VersionSnapshotSummary[]; meta: PaginationMeta }> {
  const { workspace } = await assertPageAccess(
    pageId,
    userId,
    WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
  );

  const skip = (query.page - 1) * query.limit;
  const filter = { pageId, workspaceId: workspace._id };
  const [total, snapshots] = await Promise.all([
    VersionSnapshotModel.countDocuments(filter).exec(),
    VersionSnapshotModel.find(filter)
      .sort({ versionNumber: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean<VersionSnapshotLean[]>()
      .exec()
  ]);

  return {
    items: snapshots.map(toVersionSummaryDto),
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}

async function capturePageSnapshot(options: {
  pageId: string;
  workspaceId: string;
  userId: string;
  title: string | null;
  isAutomatic: boolean;
}): Promise<VersionSnapshotSummary> {
  const activeBlocks = await BlockModel.find({
    pageId: options.pageId,
    workspaceId: options.workspaceId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  const blocksData = activeBlocks.map(toBlockDto);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const latest = await VersionSnapshotModel.findOne({ pageId: options.pageId })
      .sort({ versionNumber: -1 })
      .lean<VersionSnapshotLean>()
      .exec();
    const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

    try {
      const created = await VersionSnapshotModel.create({
        pageId: options.pageId,
        workspaceId: options.workspaceId,
        versionNumber: nextVersionNumber,
        title: options.title,
        blocksData,
        isAutomatic: options.isAutomatic,
        createdBy: options.userId
      });
      return toVersionSummaryDto(created.toObject() as VersionSnapshotLean);
    } catch (error) {
      if (isDuplicateKeyError(error) && attempt < 2) {
        continue;
      }
      throw error;
    }
  }

  throw new AppError('Failed to allocate unique version snapshot number', 409, 'VERSION_CONFLICT');
}

export async function createAutoSnapshotIfDue(
  pageId: string,
  workspaceId: string,
  userId: string,
  now = new Date()
): Promise<VersionSnapshotSummary | null> {
  const cutoff = new Date(now.getTime() - AUTO_SNAPSHOT_INTERVAL_MS);
  const recentAuto = await VersionSnapshotModel.findOne({
    pageId,
    isAutomatic: true,
    createdAt: { $gt: cutoff }
  })
    .sort({ createdAt: -1 })
    .lean<VersionSnapshotLean>()
    .exec();

  if (recentAuto) {
    return null;
  }

  return capturePageSnapshot({
    pageId,
    workspaceId,
    userId,
    title: null,
    isAutomatic: true
  });
}

export async function createPageVersion(
  pageId: string,
  userId: string,
  input: CreateVersionRequest
): Promise<VersionSnapshotSummary> {
  const { workspace } = await assertPageAccess(
    pageId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT,
    {
      requireActiveWorkspace: true,
      deletedPageBehavior: 'bad_request'
    }
  );

  return capturePageSnapshot({
    pageId,
    workspaceId: String(workspace._id),
    userId,
    title: input.title ?? null,
    isAutomatic: false
  });
}

export async function getPageVersionById(
  versionId: string,
  userId: string
): Promise<VersionSnapshotDetail> {
  const snapshot = await VersionSnapshotModel.findById(versionId)
    .lean<VersionSnapshotLean>()
    .exec();

  if (!snapshot) {
    throw new AppError('Version snapshot not found', 404, 'VERSION_NOT_FOUND');
  }

  await assertPageAccess(String(snapshot.pageId), userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  return toVersionDetailDto(snapshot);
}

export async function restorePageVersion(
  pageId: string,
  versionId: string,
  userId: string
): Promise<{ version: VersionSnapshotSummary; blocks: Block[] }> {
  const { workspace } = await assertPageAccess(
    pageId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT,
    {
      requireActiveWorkspace: true,
      deletedPageBehavior: 'bad_request'
    }
  );

  const snapshot = await VersionSnapshotModel.findOne({
    _id: versionId,
    pageId,
    workspaceId: workspace._id
  })
    .lean<VersionSnapshotLean>()
    .exec();

  if (!snapshot) {
    throw new AppError('Version snapshot not found', 404, 'VERSION_NOT_FOUND');
  }

  const snapshotBlocks = Array.isArray(snapshot.blocksData) ? snapshot.blocksData : [];
  const targetBlockIds = new Set(snapshotBlocks.map((b) => b.id));
  const broadcaster = getRealtimeBroadcaster();
  const now = new Date();

  const existingActive = await BlockModel.find({
    pageId,
    workspaceId: workspace._id,
    isDeleted: false
  })
    .lean<BlockLean[]>()
    .exec();

  for (const active of existingActive) {
    if (!targetBlockIds.has(String(active._id))) {
      const softDeleted = await BlockModel.findOneAndUpdate(
        { _id: active._id, pageId, workspaceId: workspace._id, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: now, updatedBy: userId }, $inc: { version: 1 } },
        { returnDocument: 'after' }
      )
        .lean<BlockLean>()
        .exec();
      if (softDeleted) {
        const dto = toBlockDto(softDeleted);
        broadcaster.emitBlockApplied({
          pageId,
          opId: `restore:${randomUUID()}`,
          block: dto,
          appliedVersion: dto.version,
          actorId: userId,
          opType: 'delete'
        });
      }
    }
  }

  const restoredBlocks: Block[] = [];
  for (const snapBlock of snapshotBlocks) {
    const existing = await BlockModel.findOne({
      _id: snapBlock.id,
      pageId,
      workspaceId: workspace._id
    })
      .lean<BlockLean>()
      .exec();

    if (existing) {
      const updated = await BlockModel.findOneAndUpdate(
        { _id: snapBlock.id, pageId, workspaceId: workspace._id },
        {
          $set: {
            type: snapBlock.type,
            content: snapBlock.type === 'divider' ? '' : snapBlock.content,
            properties: snapBlock.properties ?? {},
            orderKey: snapBlock.orderKey,
            isDeleted: false,
            deletedAt: null,
            updatedBy: userId
          },
          $inc: { version: 1 }
        },
        { returnDocument: 'after' }
      )
        .lean<BlockLean>()
        .exec();

      if (updated) {
        const dto = toBlockDto(updated);
        restoredBlocks.push(dto);
        broadcaster.emitBlockApplied({
          pageId,
          opId: `restore:${randomUUID()}`,
          block: dto,
          appliedVersion: dto.version,
          actorId: userId,
          opType: 'update'
        });
      }
    } else {
      const created = await BlockModel.create({
        _id: snapBlock.id,
        pageId,
        workspaceId: workspace._id,
        type: snapBlock.type,
        content: snapBlock.type === 'divider' ? '' : snapBlock.content,
        properties: snapBlock.properties ?? {},
        orderKey: snapBlock.orderKey,
        version: 1,
        isDeleted: false,
        deletedAt: null,
        createdBy: userId,
        updatedBy: userId
      });
      const dto = toBlockDto(created.toObject() as BlockLean);
      restoredBlocks.push(dto);
      broadcaster.emitBlockApplied({
        pageId,
        opId: `restore:${randomUUID()}`,
        block: dto,
        appliedVersion: dto.version,
        actorId: userId,
        opType: 'insert'
      });
    }
  }

  restoredBlocks.sort((a, b) => a.orderKey.localeCompare(b.orderKey));

  broadcaster.emitPageEvent(pageId, 'server:version_restored', {
    pageId,
    versionId,
    versionNumber: snapshot.versionNumber
  });

  return {
    version: toVersionSummaryDto(snapshot),
    blocks: restoredBlocks
  };
}
