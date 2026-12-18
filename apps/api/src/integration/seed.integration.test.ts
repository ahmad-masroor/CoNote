import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config/index.js';
import { hashPassword, pickPresenceColor, verifyPassword } from '../lib/crypto.js';
import { BlockModel } from '../modules/blocks/blocks.model.js';
import { CommentModel } from '../modules/comments/comments.model.js';
import {
  DatabaseModel,
  DatabaseRowModel,
  DatabaseViewModel
} from '../modules/databases/databases.model.js';
import { ImportRecordModel } from '../modules/imports/imports.model.js';
import { PageModel } from '../modules/pages/pages.model.js';
import { ShareLinkModel } from '../modules/sharing/sharing.model.js';
import { UserModel } from '../modules/users/users.model.js';
import { VersionSnapshotModel } from '../modules/versions/versions.model.js';
import {
  WorkspaceMembershipModel,
  WorkspaceModel
} from '../modules/workspaces/workspaces.model.js';
import { runSeed } from '../scripts/seed.js';
import {
  clearTestDatabase,
  connectTestDatabase,
  disconnectTestDatabase
} from './testDb.js';

describe('Dev Seed Script Integration', () => {
  beforeAll(async () => {
    await connectTestDatabase();
  });

  beforeEach(async () => {
    await connectTestDatabase();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await connectTestDatabase();
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  it('refuses to run when NODE_ENV is production', async () => {
    const prev = config.NODE_ENV;
    config.NODE_ENV = 'production';
    try {
      await expect(runSeed()).rejects.toThrow(/production/i);
    } finally {
      config.NODE_ENV = prev;
    }
  });

  it('seeds dev users, workspace, memberships, and page tree idempotently without duplicating records', async () => {
    const first = await runSeed();
    expect(first).toEqual({
      usersCreated: 4,
      workspaceCreated: true,
      membershipsCreated: 4,
      pagesCreated: 4
    });

    const readDemoCounts = async () => {
      await connectTestDatabase();
      return {
        blocks: await BlockModel.countDocuments({}).exec(),
        comments: await CommentModel.countDocuments({}).exec(),
        versionSnapshots: await VersionSnapshotModel.countDocuments({}).exec(),
        shares: await ShareLinkModel.countDocuments({}).exec(),
        databases: await DatabaseModel.countDocuments({}).exec(),
        databaseRows: await DatabaseRowModel.countDocuments({}).exec(),
        databaseViews: await DatabaseViewModel.countDocuments({}).exec(),
        importRecords: await ImportRecordModel.countDocuments({}).exec()
      };
    };
    const expectedDemoCounts = {
      blocks: 10,
      comments: 2,
      versionSnapshots: 1,
      shares: 1,
      databases: 2,
      databaseRows: 5,
      databaseViews: 4,
      importRecords: 1
    };
    expect(await readDemoCounts()).toEqual(expectedDemoCounts);

    const second = await runSeed();
    expect(second).toEqual({
      usersCreated: 0,
      workspaceCreated: false,
      membershipsCreated: 0,
      pagesCreated: 0
    });

    await connectTestDatabase();
    expect(await readDemoCounts()).toEqual(expectedDemoCounts);
    expect(await UserModel.countDocuments({}).exec()).toBe(4);
    expect(await WorkspaceModel.countDocuments({}).exec()).toBe(1);
    expect(await WorkspaceMembershipModel.countDocuments({}).exec()).toBe(4);
    expect(await PageModel.countDocuments({}).exec()).toBe(9);
  });

  it('resets mismatched seed user password without rehashing valid seed users or touching non-seed users', async () => {
    const staleOwnerHash = await hashPassword('OldDifferentPass!999');
    const customUserHash = await hashPassword('CustomNonSeed!456');

    await UserModel.create({
      email: 'owner@conote.dev',
      passwordHash: staleOwnerHash,
      fullName: 'CoNote Owner',
      avatarUrl: null,
      color: pickPresenceColor('owner@conote.dev')
    });

    await UserModel.create({
      email: 'custom.nonseed@example.com',
      passwordHash: customUserHash,
      fullName: 'Custom User',
      avatarUrl: null,
      color: pickPresenceColor('custom.nonseed@example.com')
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const first = await runSeed();
      expect(first.usersCreated).toBe(3);

      const firstOutput = logSpy.mock.calls.flat().join('\n');
      expect(firstOutput).toContain('Users created: 3 / passwords reset: 1 / unchanged: 0');

      await connectTestDatabase();
      const seedEmails = [
        'owner@conote.dev',
        'admin@conote.dev',
        'member@conote.dev',
        'guest@conote.dev'
      ];
      const hashesAfterFirst = new Map<string, string>();

      for (const email of seedEmails) {
        const user = await UserModel.findOne({ email })
          .select('+passwordHash')
          .lean<{ passwordHash: string }>()
          .exec();
        expect(user).not.toBeNull();
        expect(await verifyPassword('ConoteDev!123', user!.passwordHash)).toBe(true);
        hashesAfterFirst.set(email, user!.passwordHash);
      }

      expect(await verifyPassword('OldDifferentPass!999', hashesAfterFirst.get('owner@conote.dev')!)).toBe(
        false
      );

      const nonSeedAfterFirst = await UserModel.findOne({ email: 'custom.nonseed@example.com' })
        .select('+passwordHash')
        .lean<{ passwordHash: string }>()
        .exec();
      expect(nonSeedAfterFirst?.passwordHash).toBe(customUserHash);
      expect(await verifyPassword('CustomNonSeed!456', nonSeedAfterFirst!.passwordHash)).toBe(true);

      logSpy.mockClear();
      const second = await runSeed();
      expect(second.usersCreated).toBe(0);

      const secondOutput = logSpy.mock.calls.flat().join('\n');
      expect(secondOutput).toContain('Users created: 0 / passwords reset: 0 / unchanged: 4');

      await connectTestDatabase();
      for (const email of seedEmails) {
        const user = await UserModel.findOne({ email })
          .select('+passwordHash')
          .lean<{ passwordHash: string }>()
          .exec();
        // Verify no needless rehashing occurred on second run.
        expect(user!.passwordHash).toBe(hashesAfterFirst.get(email));
      }

      const nonSeedAfterSecond = await UserModel.findOne({ email: 'custom.nonseed@example.com' })
        .select('+passwordHash')
        .lean<{ passwordHash: string }>()
        .exec();
      expect(nonSeedAfterSecond?.passwordHash).toBe(customUserHash);
    } finally {
      logSpy.mockRestore();
    }
  });
});
