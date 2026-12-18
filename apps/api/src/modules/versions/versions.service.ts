import { randomUUID } from 'node:crypto';
import type {
  Block,
  CreateVersionRequest,
  PaginationMeta,
  PaginationQuery,
  UpdateVersionRequest,
  VersionSnapshotDetail,
  VersionSnapshotSummary
} from '@conote/contracts';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, toBlockDto, type BlockLean } from '../blocks/blocks.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { toUserSummary, UserModel, type UserLean } from '../users/users.model.js';
import {
  toVersionDetailDto,
  toVersionSummaryDto,
  VersionSnapshotModel,
  type VersionSnapshotLean
} from './versions.model.js';

export const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;
export const MAX_SNAPSHOTS_PER_PAGE = 50;
export const KEEP_NEWEST_AUTO_SNAPSHOTS = 10;
export const MAX_PRE_RESTORE_SNAPSHOTS = 10;
export const MAX_MANUAL_OR_NAMED_VERSIONS = 100;

function versionLimitError(): AppError {
  return new AppError(
    `This page already has the maximum of ${MAX_MANUAL_OR_NAMED_VERSIONS} manual or named versions`,
    409,
    'VERSION_LIMIT_REACHED'
  );
}

async function countManualOrNamedVersions(pageId: string, workspaceId: string): Promise<number> {
  return VersionSnapshotModel.countDocuments({
    pageId,
    workspaceId,
    isPreRestore: { $ne: true },
    $or: [{ isAutomatic: false }, { title: { $ne: null } }]
  }).exec();
}

export function chooseAutoSnapshotsToKeep(
  snapshots: ReadonlyArray<{ id: string; createdAt: Date | string }>
): string[] {
  const kept: string[] = [];
  const seenDays = new Set<string>();
  snapshots.slice(0, MAX_SNAPSHOTS_PER_PAGE).forEach((snapshot, index) => {
    if (index < KEEP_NEWEST_AUTO_SNAPSHOTS) {
      kept.push(snapshot.id);
      return;
    }
    const day = new Date(snapshot.createdAt).toISOString().slice(0, 10);
    if (!seenDays.has(day)) {
      seenDays.add(day);
      kept.push(snapshot.id);
    }
  });
  return kept;
}

async function loadAuthorSummaryMap(
  userIds: string[]
): Promise<Map<string, ReturnType<typeof toUserSummary>>> {
  const uniqueIds = [...new Set(userIds)].filter((id) => id.length > 0);
  if (uniqueIds.length === 0) return new Map();
  const users = await UserModel.find({ _id: { $in: uniqueIds } }).lean<UserLean[]>().exec();
  const map = new Map<string, ReturnType<typeof toUserSummary>>();
  for (const user of users) {
    map.set(String(user._id), toUserSummary(user));
  }
  return map;
}

export async function prunePageSnapshots(pageId: string): Promise<{ deletedCount: number }> {
  const candidates = await VersionSnapshotModel.find({
    pageId,
    isAutomatic: true,
    isPreRestore: false,
    title: null
  })
    .sort({ versionNumber: -1 })
    .limit(MAX_SNAPSHOTS_PER_PAGE)
    .select('_id createdAt')
    .lean<Array<{ _id: unknown; createdAt: Date | string }>>()
    .exec();

  const keepIds = chooseAutoSnapshotsToKeep(
    candidates.map((snapshot) => ({ id: String(snapshot._id), createdAt: snapshot.createdAt }))
  );

  const result = await VersionSnapshotModel.deleteMany({
    pageId,
    isAutomatic: true,
    isPreRestore: false,
    title: null,
    _id: { $nin: keepIds }
  }).exec();

  const preRestoreCandidates = await VersionSnapshotModel.find({
    pageId,
    isPreRestore: true
  })
    .sort({ versionNumber: -1 })
    .limit(MAX_PRE_RESTORE_SNAPSHOTS)
    .select('_id')
    .lean<Array<{ _id: unknown }>>()
    .exec();
  const keepPreRestoreIds = preRestoreCandidates.map((snapshot) => String(snapshot._id));
  const preRestoreResult = await VersionSnapshotModel.deleteMany({
    pageId,
    isPreRestore: true,
    _id: { $nin: keepPreRestoreIds }
  }).exec();

  return { deletedCount: (result.deletedCount ?? 0) + (preRestoreResult.deletedCount ?? 0) };
}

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

  const authorMap = await loadAuthorSummaryMap(snapshots.map((snapshot) => String(snapshot.createdBy)));
  return {
    items: snapshots.map((snapshot) =>
      toVersionSummaryDto(snapshot, authorMap.get(String(snapshot.createdBy)))
    ),
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}

async function capturePageSnapshot(options: {
  pageId: string;
  workspaceId: string;
  userId: string;
  title: string | null;
  isAutomatic: boolean;
  isPreRestore?: boolean;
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
        isPreRestore: options.isPreRestore ?? false,
        createdBy: options.userId
      });
      const summary = toVersionSummaryDto(created.toObject() as VersionSnapshotLean);
      try {
        await prunePageSnapshots(options.pageId);
      } catch (error) {
        logger.warn('Version snapshot pruning failed', {
          pageId: options.pageId,
          error: error instanceof Error ? error.message : String(error)
        });
      }
      return summary;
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

  const currentManualOrNamed = await countManualOrNamedVersions(pageId, String(workspace._id));
  if (currentManualOrNamed >= MAX_MANUAL_OR_NAMED_VERSIONS) {
    throw versionLimitError();
  }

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

  const author = await UserModel.findById(snapshot.createdBy).lean<UserLean>().exec();
  return toVersionDetailDto(snapshot, author ? toUserSummary(author) : undefined);
}

export async function renamePageVersion(
  versionId: string,
  userId: string,
  input: UpdateVersionRequest
): Promise<VersionSnapshotSummary> {
  const snapshot = await VersionSnapshotModel.findById(versionId)
    .lean<VersionSnapshotLean>()
    .exec();
  if (!snapshot) {
    throw new AppError('Version snapshot not found', 404, 'VERSION_NOT_FOUND');
  }

  const { workspace } = await assertPageAccess(
    String(snapshot.pageId),
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT,
    {
      requireActiveWorkspace: true,
      deletedPageBehavior: 'bad_request'
    }
  );

  const countsTowardCap = !snapshot.isPreRestore;
  const wasCounted =
    countsTowardCap &&
    (snapshot.isAutomatic === false || typeof snapshot.title === 'string');
  if (countsTowardCap && !wasCounted) {
    const currentManualOrNamed = await countManualOrNamedVersions(
      String(snapshot.pageId),
      String(workspace._id)
    );
    if (currentManualOrNamed >= MAX_MANUAL_OR_NAMED_VERSIONS) {
      throw versionLimitError();
    }
  }

  const updated = await VersionSnapshotModel.findOneAndUpdate(
    { _id: versionId, pageId: snapshot.pageId, workspaceId: workspace._id },
    { $set: { title: input.title } },
    { returnDocument: 'after', runValidators: true }
  )
    .lean<VersionSnapshotLean>()
    .exec();

  if (!updated) {
    throw new AppError('Version snapshot not found', 404, 'VERSION_NOT_FOUND');
  }

  const author = await UserModel.findById(updated.createdBy).lean<UserLean>().exec();
  const dto = toVersionSummaryDto(updated, author ? toUserSummary(author) : undefined);

  getRealtimeBroadcaster().emitPageEvent(String(snapshot.pageId), 'server:version_updated', {
    pageId: String(snapshot.pageId),
    version: dto
  });

  return dto;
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

  // Preserve the current page before overwriting it with the restored snapshot.
  await capturePageSnapshot({
    pageId,
    workspaceId: String(workspace._id),
    userId,
    title: null,
    isAutomatic: false,
    isPreRestore: true
  });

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
    versionNumber: snapshot.versionNumber,
    actorId: userId
  });

  return {
    version: toVersionSummaryDto(snapshot),
    blocks: restoredBlocks
  };
}
