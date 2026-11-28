import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config/index.js';
import { PageModel } from '../modules/pages/pages.model.js';
import { UserModel } from '../modules/users/users.model.js';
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

    const second = await runSeed();
    expect(second).toEqual({
      usersCreated: 0,
      workspaceCreated: false,
      membershipsCreated: 0,
      pagesCreated: 0
    });

    await connectTestDatabase();
    expect(await UserModel.countDocuments({}).exec()).toBe(4);
    expect(await WorkspaceModel.countDocuments({}).exec()).toBe(1);
    expect(await WorkspaceMembershipModel.countDocuments({}).exec()).toBe(4);
    expect(await PageModel.countDocuments({}).exec()).toBe(4);
  });
});
