import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface StoredBlock {
  _id: string;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  type: 'paragraph';
  content: string;
  properties: Record<string, unknown>;
  orderKey: string;
  version: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredSnapshot {
  _id: Types.ObjectId;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  versionNumber: number;
  title: string | null;
  blocksData: unknown[];
  isAutomatic: boolean;
  isPreRestore: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
}

const stores = vi.hoisted(() => ({
  blocks: [] as StoredBlock[],
  snapshots: [] as StoredSnapshot[]
}));

vi.mock('../blocks/blocks.model.js', () => ({
  toBlockDto: (b: StoredBlock) => ({
    id: String(b._id),
    pageId: String(b.pageId),
    workspaceId: String(b.workspaceId),
    type: b.type,
    content: b.content,
    properties: b.properties,
    orderKey: b.orderKey,
    version: b.version,
    createdBy: String(b.createdBy),
    updatedBy: String(b.updatedBy),
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString()
  }),
  BlockModel: {
    find: (filter: { pageId: string; isDeleted: boolean }) => {
      const q = {
        sort: () => q,
        lean: () => q,
        exec: async () =>
          stores.blocks.filter(
            (b) => String(b.pageId) === String(filter.pageId) && b.isDeleted === filter.isDeleted
          )
      };
      return q;
    }
  }
}));

vi.mock('./versions.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  return {
    toVersionSummaryDto: (doc: StoredSnapshot) => ({
      id: String(doc._id),
      pageId: String(doc.pageId),
      workspaceId: String(doc.workspaceId),
      versionNumber: doc.versionNumber,
      title: doc.title ?? null,
      blockCount: Array.isArray(doc.blocksData) ? doc.blocksData.length : 0,
      isAutomatic: Boolean(doc.isAutomatic),
      isPreRestore: Boolean(doc.isPreRestore),
      createdBy: String(doc.createdBy),
      createdAt: doc.createdAt.toISOString()
    }),
    toVersionDetailDto: (doc: StoredSnapshot) => ({
      id: String(doc._id),
      pageId: String(doc.pageId),
      workspaceId: String(doc.workspaceId),
      versionNumber: doc.versionNumber,
      title: doc.title ?? null,
      blockCount: Array.isArray(doc.blocksData) ? doc.blocksData.length : 0,
      isAutomatic: Boolean(doc.isAutomatic),
      isPreRestore: Boolean(doc.isPreRestore),
      createdBy: String(doc.createdBy),
      createdAt: doc.createdAt.toISOString(),
      blocksData: doc.blocksData
    }),
    VersionSnapshotModel: {
      find: () => ({
        sort: () => ({
          limit: () => ({
            select: () => ({
              lean: () => ({
                exec: async () => []
              })
            })
          })
        })
      }),
      deleteMany: () => ({
        exec: async () => ({ deletedCount: 0 })
      }),
      findOne: (filter: {
        pageId: string;
        isAutomatic?: boolean;
        createdAt?: { $gt: Date };
      }) => ({
        sort: (sortSpec: { versionNumber?: -1; createdAt?: -1 }) => ({
          lean: () => ({
            exec: async () => {
              const matches = stores.snapshots.filter((s) => {
                if (String(s.pageId) !== String(filter.pageId)) return false;
                if (filter.isAutomatic !== undefined && s.isAutomatic !== filter.isAutomatic) {
                  return false;
                }
                if (filter.createdAt?.$gt && !(s.createdAt > filter.createdAt.$gt)) {
                  return false;
                }
                return true;
              });
              matches.sort((a, b) =>
                sortSpec.versionNumber
                  ? b.versionNumber - a.versionNumber
                  : b.createdAt.getTime() - a.createdAt.getTime()
              );
              return matches[0] ?? null;
            }
          })
        })
      }),
      create: async (doc: {
        pageId: string;
        workspaceId: string;
        versionNumber: number;
        title: string | null;
        blocksData: unknown[];
        isAutomatic: boolean;
        isPreRestore?: boolean;
        createdBy: string;
      }) => {
        const stored: StoredSnapshot = {
          _id: new MongooseTypes.ObjectId(),
          pageId: new MongooseTypes.ObjectId(doc.pageId),
          workspaceId: new MongooseTypes.ObjectId(String(doc.workspaceId)),
          versionNumber: doc.versionNumber,
          title: doc.title,
          blocksData: doc.blocksData,
          isAutomatic: doc.isAutomatic,
          isPreRestore: doc.isPreRestore ?? false,
          createdBy: new MongooseTypes.ObjectId(doc.createdBy),
          createdAt: new Date()
        };
        stores.snapshots.push(stored);
        return { toObject: () => ({ ...stored }) };
      }
    }
  };
});

import {
  AUTO_SNAPSHOT_INTERVAL_MS,
  chooseAutoSnapshotsToKeep,
  createAutoSnapshotIfDue,
  KEEP_NEWEST_AUTO_SNAPSHOTS,
  MAX_SNAPSHOTS_PER_PAGE
} from './versions.service.js';

describe('Automatic version snapshots', () => {
  const pageId = String(new Types.ObjectId());
  const workspaceId = String(new Types.ObjectId());
  const userId = String(new Types.ObjectId());

  beforeEach(() => {
    stores.blocks.length = 0;
    stores.snapshots.length = 0;

    const now = new Date();
    stores.blocks.push({
      _id: randomUUID(),
      pageId: new Types.ObjectId(pageId),
      workspaceId: new Types.ObjectId(workspaceId),
      type: 'paragraph',
      content: 'Live block text',
      properties: {},
      orderKey: 'a0',
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: new Types.ObjectId(userId),
      updatedBy: new Types.ObjectId(userId),
      createdAt: now,
      updatedAt: now
    });
  });

  it('creates an automatic snapshot once, debounces within 10 minutes, and creates another after 10 minutes', async () => {
    const t0 = new Date('2026-11-28T10:00:00.000Z');
    const first = await createAutoSnapshotIfDue(pageId, workspaceId, userId, t0);
    expect(first).not.toBeNull();
    expect(first!.isAutomatic).toBe(true);
    expect(first!.versionNumber).toBe(1);
    expect(first!.blockCount).toBe(1);
    // Align stored snapshot timestamp to simulated t0 clock
    stores.snapshots[0].createdAt = t0;

    // 5 minutes later -> throttled
    const tWithin = new Date(t0.getTime() + 5 * 60 * 1000);
    const debounced = await createAutoSnapshotIfDue(pageId, workspaceId, userId, tWithin);
    expect(debounced).toBeNull();
    expect(stores.snapshots).toHaveLength(1);

    // 10 minutes + 1 second later -> creates second automatic snapshot
    const tAfter = new Date(t0.getTime() + AUTO_SNAPSHOT_INTERVAL_MS + 1000);
    const second = await createAutoSnapshotIfDue(pageId, workspaceId, userId, tAfter);
    expect(second).not.toBeNull();
    expect(second!.isAutomatic).toBe(true);
    expect(second!.versionNumber).toBe(2);
    expect(stores.snapshots).toHaveLength(2);
  });

  it('keeps the newest 10 automatic snapshots and one per UTC day beyond that, capped at 50', () => {
    const uniqueDays = Array.from({ length: 70 }, (_, index) => ({
      id: `snap-${index}`,
      createdAt: new Date(Date.UTC(2026, 0, 30) - index * 24 * 60 * 60 * 1000)
    }));
    const keptUniqueDays = chooseAutoSnapshotsToKeep(uniqueDays);
    expect(keptUniqueDays).toHaveLength(MAX_SNAPSHOTS_PER_PAGE);
    expect(keptUniqueDays[0]).toBe('snap-0');
    expect(keptUniqueDays).toContain('snap-49');
    expect(keptUniqueDays).not.toContain('snap-50');

    const sameDay = Array.from({ length: 13 }, (_, index) => ({
      id: `same-${index}`,
      createdAt: new Date(Date.UTC(2026, 0, 30, 12, index))
    }));
    const keptSameDay = chooseAutoSnapshotsToKeep(sameDay);
    expect(keptSameDay).toHaveLength(KEEP_NEWEST_AUTO_SNAPSHOTS + 1);
    expect(keptSameDay.at(-1)).toBe('same-10');
  });
});
