import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Types } from 'mongoose';
import type { WorkspaceRole } from '@conote/contracts';
import { config } from '../config/index.js';
import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import { hashPassword, pickPresenceColor, verifyPassword } from '../lib/crypto.js';
import { PageModel, type PageLean } from '../modules/pages/pages.model.js';
import { UserModel, type UserLean } from '../modules/users/users.model.js';
import {
  WorkspaceMembershipModel,
  WorkspaceModel,
  type WorkspaceLean
} from '../modules/workspaces/workspaces.model.js';

const DEV_SEED_PASSWORD = 'ConoteDev!123';

interface SeedUserSpec {
  email: string;
  fullName: string;
  role: WorkspaceRole;
}

const SEED_USERS: SeedUserSpec[] = [
  { email: 'owner@conote.dev', fullName: 'CoNote Owner', role: 'owner' },
  { email: 'admin@conote.dev', fullName: 'CoNote Admin', role: 'admin' },
  { email: 'member@conote.dev', fullName: 'CoNote Member', role: 'member' },
  { email: 'guest@conote.dev', fullName: 'CoNote Guest', role: 'guest' }
];

async function upsertSeedPage(params: {
  workspaceId: Types.ObjectId | string;
  parentPageId: Types.ObjectId | string | null;
  title: string;
  icon: string;
  orderIndex: number;
  createdBy: Types.ObjectId | string;
}): Promise<{ page: PageLean; created: boolean }> {
  const existing = await PageModel.findOne({
    workspaceId: params.workspaceId,
    parentPageId: params.parentPageId,
    title: params.title,
    isDeleted: false
  })
    .lean<PageLean>()
    .exec();

  if (existing) {
    return { page: existing, created: false };
  }

  const created = await PageModel.create({
    workspaceId: params.workspaceId,
    parentPageId: params.parentPageId,
    title: params.title,
    icon: params.icon,
    coverUrl: null,
    orderIndex: params.orderIndex,
    isDeleted: false,
    deletedAt: null,
    createdBy: params.createdBy
  });

  return { page: created.toObject() as PageLean, created: true };
}

export async function runSeed(): Promise<{
  usersCreated: number;
  workspaceCreated: boolean;
  membershipsCreated: number;
  pagesCreated: number;
}> {
  if (config.NODE_ENV === 'production') {
    throw new Error('Refusing to run dev seed script when NODE_ENV=production');
  }

  await connectDatabase();

  let usersCreated = 0;
  let passwordsReset = 0;
  let usersUnchanged = 0;
  let workspaceCreated = false;
  let membershipsCreated = 0;
  let pagesCreated = 0;

  try {
    const userIdsByEmail = new Map<string, Types.ObjectId | string>();

    for (const spec of SEED_USERS) {
      let user = await UserModel.findOne({ email: spec.email })
        .select('+passwordHash')
        .lean<UserLean & { passwordHash?: string }>()
        .exec();
      if (!user) {
        const passwordHash = await hashPassword(DEV_SEED_PASSWORD);
        const created = await UserModel.create({
          email: spec.email,
          passwordHash,
          fullName: spec.fullName,
          avatarUrl: null,
          color: pickPresenceColor(spec.email)
        });
        user = created.toObject() as UserLean & { passwordHash?: string };
        usersCreated += 1;
      } else {
        const storedHash = typeof user.passwordHash === 'string' ? user.passwordHash : '';
        const matchesSeedPassword = await verifyPassword(DEV_SEED_PASSWORD, storedHash);
        if (!matchesSeedPassword) {
          const freshHash = await hashPassword(DEV_SEED_PASSWORD);
          await UserModel.updateOne(
            { _id: user._id },
            { $set: { passwordHash: freshHash } }
          ).exec();
          passwordsReset += 1;
        } else {
          usersUnchanged += 1;
        }
      }
      userIdsByEmail.set(spec.email, user._id);
    }

    const ownerUserId = userIdsByEmail.get('owner@conote.dev')!;
    let workspace = await WorkspaceModel.findOne({ slug: 'conote-demo' })
      .lean<WorkspaceLean>()
      .exec();
    if (!workspace) {
      const created = await WorkspaceModel.create({
        name: 'CoNote Demo Workspace',
        slug: 'conote-demo',
        ownerId: ownerUserId,
        isArchived: false
      });
      workspace = created.toObject() as WorkspaceLean;
      workspaceCreated = true;
    }

    for (const spec of SEED_USERS) {
      const userId = userIdsByEmail.get(spec.email)!;
      const existingMembership = await WorkspaceMembershipModel.findOne({
        workspaceId: workspace._id,
        userId
      })
        .lean()
        .exec();

      if (!existingMembership) {
        await WorkspaceMembershipModel.create({
          workspaceId: workspace._id,
          userId,
          role: spec.role
        });
        membershipsCreated += 1;
      }
    }

    const root1 = await upsertSeedPage({
      workspaceId: workspace._id,
      parentPageId: null,
      title: 'Getting Started',
      icon: '🚀',
      orderIndex: 0,
      createdBy: ownerUserId
    });
    if (root1.created) pagesCreated += 1;

    const child1 = await upsertSeedPage({
      workspaceId: workspace._id,
      parentPageId: root1.page._id,
      title: 'Architecture Overview',
      icon: '🏗️',
      orderIndex: 0,
      createdBy: ownerUserId
    });
    if (child1.created) pagesCreated += 1;

    const grandchild1 = await upsertSeedPage({
      workspaceId: workspace._id,
      parentPageId: child1.page._id,
      title: 'API & Auth Notes',
      icon: '🔐',
      orderIndex: 0,
      createdBy: userIdsByEmail.get('admin@conote.dev')!
    });
    if (grandchild1.created) pagesCreated += 1;

    const root2 = await upsertSeedPage({
      workspaceId: workspace._id,
      parentPageId: null,
      title: 'Team Meeting Notes',
      icon: '📝',
      orderIndex: 1,
      createdBy: userIdsByEmail.get('member@conote.dev')!
    });
    if (root2.created) pagesCreated += 1;

    console.log('\nCoNote dev seed complete:');
    console.log(
      `  Users created: ${usersCreated} / passwords reset: ${passwordsReset} / unchanged: ${usersUnchanged}`
    );
    console.log(
      `  Workspace created: ${workspaceCreated}, Memberships created: ${membershipsCreated}, Pages created: ${pagesCreated}`
    );
    console.log('  Workspace: CoNote Demo Workspace (slug: conote-demo)');
    console.log('  Dev Credentials:');
    for (const spec of SEED_USERS) {
      console.log(`    - [${spec.role}] ${spec.email} / ${DEV_SEED_PASSWORD}`);
    }
    console.log('');

    return { usersCreated, workspaceCreated, membershipsCreated, pagesCreated };
  } finally {
    await disconnectDatabase();
  }
}

const isMainModule =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  runSeed().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
