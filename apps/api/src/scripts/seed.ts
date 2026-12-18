import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Types } from 'mongoose';
import type { BlockType, WorkspaceRole } from '@conote/contracts';
import { config } from '../config/index.js';
import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import { generateOpaqueToken, hashPassword, pickPresenceColor, verifyPassword } from '../lib/crypto.js';
import { BlockModel, toBlockDto, type BlockLean } from '../modules/blocks/blocks.model.js';
import { generateOrderKeyBetween } from '../modules/blocks/fractionalOrder.js';
import { CommentModel } from '../modules/comments/comments.model.js';
import {
  DatabaseModel,
  DatabaseRowModel,
  DatabaseViewModel
} from '../modules/databases/databases.model.js';
import { ImportRecordModel } from '../modules/imports/imports.model.js';
import { PageModel, type PageLean } from '../modules/pages/pages.model.js';
import { ShareLinkModel } from '../modules/sharing/sharing.model.js';
import { UserModel, type UserLean } from '../modules/users/users.model.js';
import { VersionSnapshotModel } from '../modules/versions/versions.model.js';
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

interface SeedBlockDraft {
  type: BlockType;
  content: string;
  properties?: Record<string, unknown>;
}

async function ensureSeedBlocks(params: {
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  drafts: SeedBlockDraft[];
}): Promise<BlockLean[]> {
  const filter = {
    pageId: params.pageId,
    workspaceId: params.workspaceId,
    isDeleted: false
  };
  const existing = await BlockModel.find(filter)
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();
  if (existing.length > 0) return existing;

  let previousOrderKey: string | null = null;
  const docs = params.drafts.map((draft) => {
    const orderKey = generateOrderKeyBetween(previousOrderKey, null);
    previousOrderKey = orderKey;
    return {
      _id: randomUUID(),
      pageId: params.pageId,
      workspaceId: params.workspaceId,
      type: draft.type,
      content: draft.type === 'divider' ? '' : draft.content,
      properties: draft.properties ?? {},
      orderKey,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: params.userId,
      updatedBy: params.userId
    };
  });
  await BlockModel.insertMany(docs);
  return BlockModel.find(filter).sort({ orderKey: 1, _id: 1 }).lean<BlockLean[]>().exec();
}

async function ensureSeedDatabase(params: {
  workspaceId: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  views: Array<{ name: string; type: 'table' | 'kanban' | 'calendar' | 'gallery' | 'list' | 'chart'; config?: Record<string, unknown> }>;
  rows: Array<Record<string, unknown>>;
}): Promise<void> {
  const existing = await DatabaseModel.findOne({
    workspaceId: params.workspaceId,
    slug: params.slug,
    isDeleted: false
  })
    .lean()
    .exec();
  if (existing) return;

  const database = await DatabaseModel.create({
    workspaceId: params.workspaceId,
    name: params.name,
    slug: params.slug,
    description: params.description,
    icon: params.icon,
    coverUrl: null,
    orderIndex: 0,
    isDeleted: false,
    deletedAt: null,
    createdBy: params.userId,
    updatedBy: params.userId
  });

  await DatabaseViewModel.insertMany(
    params.views.map((view, index) => ({
      databaseId: database._id,
      name: view.name,
      type: view.type,
      config: view.config ?? {},
      orderIndex: index,
      createdBy: params.userId,
      updatedBy: params.userId
    }))
  );

  let previousOrderKey: string | null = null;
  const pages = await PageModel.insertMany(params.rows.map(properties => ({
    workspaceId: params.workspaceId, title: String(properties.title), createdBy: params.userId
  })));
  const rows = params.rows.map((properties,index) => {
    const orderKey = generateOrderKeyBetween(previousOrderKey, null);
    previousOrderKey = orderKey;
    return {
      databaseId: database._id,
      pageId: pages[index]._id,
      properties,
      orderKey,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: params.userId,
      updatedBy: params.userId
    };
  });
  await DatabaseRowModel.insertMany(rows);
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

    // Demo content: blocks, a comment thread, a snapshot, a share link, databases, and an import record.
    const gettingStartedBlocks = await ensureSeedBlocks({
      pageId: root1.page._id,
      workspaceId: workspace._id,
      userId: ownerUserId,
      drafts: [
        { type: 'heading_1', content: 'Welcome to CoNote', properties: { level: 1 } },
        {
          type: 'paragraph',
          content:
            "Your team's brain, without the noise. This demo workspace includes a comment thread, version history, a share link, databases, and an imported AI chat."
        },
        {
          type: 'paragraph',
          content:
            'Start a discussion on any block with the comment icon. Type @ in a comment to mention a workspace member.'
        },
        {
          type: 'checklist',
          content: 'Open History in the top bar and preview a snapshot',
          properties: { checked: false }
        },
        {
          type: 'callout',
          content: 'Snapshots are saved automatically, and restoring one first preserves the current page.',
          properties: { calloutType: 'tip' }
        },
        {
          type: 'paragraph',
          content: 'Open the share dialog on this page to see the active read-only link.'
        }
      ]
    });

    const meetingBlocks = await ensureSeedBlocks({
      pageId: root2.page._id,
      workspaceId: workspace._id,
      userId: ownerUserId,
      drafts: [
        { type: 'heading_1', content: 'Imported AI chat: Launch checklist', properties: { level: 1 } },
        {
          type: 'callout',
          content: 'How should we prepare the release?',
          properties: { calloutType: 'info' }
        },
        {
          type: 'paragraph',
          content:
            '1. Run the full test suite.\n2. Verify deployment env vars.\n3. Confirm the on-call rota.'
        },
        {
          type: 'checklist',
          content: 'Confirm production cookie settings',
          properties: { checked: false }
        }
      ]
    });

    if (meetingBlocks.length > 0) {
      const existingImport = await ImportRecordModel.findOne({
        pageId: root2.page._id,
        workspaceId: workspace._id,
        sourceType: 'chatgpt',
        originalFileName: 'launch-checklist.json'
      })
        .lean()
        .exec();
      if (!existingImport) {
        await ImportRecordModel.create({
          pageId: root2.page._id,
          workspaceId: workspace._id,
          sourceType: 'chatgpt',
          originalFileName: 'launch-checklist.json',
          blocksCreated: meetingBlocks.length,
          importedBy: ownerUserId
        });
      }
    }

    if (gettingStartedBlocks.length > 1) {
      const targetBlock = gettingStartedBlocks[1];
      const memberUserId = userIdsByEmail.get('member@conote.dev')!;
      const existingRootComment = await CommentModel.findOne({
        blockId: String(targetBlock._id),
        pageId: root1.page._id,
        workspaceId: workspace._id,
        parentId: null,
        content: 'Welcome! Add questions or ideas in this thread.'
      })
        .lean()
        .exec();
      if (!existingRootComment) {
        const rootComment = await CommentModel.create({
          blockId: String(targetBlock._id),
          pageId: root1.page._id,
          workspaceId: workspace._id,
          authorId: ownerUserId,
          content: 'Welcome! Add questions or ideas in this thread.',
          isResolved: false,
          resolvedBy: null,
          parentId: null,
          mentions: [String(memberUserId)]
        });
        await CommentModel.create({
          blockId: String(targetBlock._id),
          pageId: root1.page._id,
          workspaceId: workspace._id,
          authorId: memberUserId,
          content: 'Looks great — I added a reply so you can see threaded comments.',
          isResolved: false,
          resolvedBy: null,
          parentId: String((rootComment as { _id: unknown })._id),
          mentions: []
        });
      }

      const existingSnapshot = await VersionSnapshotModel.findOne({
        pageId: root1.page._id,
        workspaceId: workspace._id,
        title: 'Getting Started baseline'
      })
        .lean()
        .exec();
      if (!existingSnapshot) {
        const latest = await VersionSnapshotModel.findOne({ pageId: root1.page._id })
          .sort({ versionNumber: -1 })
          .lean<{ versionNumber: number }>()
          .exec();
        await VersionSnapshotModel.create({
          pageId: root1.page._id,
          workspaceId: workspace._id,
          versionNumber: (latest?.versionNumber ?? 0) + 1,
          title: 'Getting Started baseline',
          blocksData: gettingStartedBlocks.map(toBlockDto),
          isAutomatic: false,
          isPreRestore: false,
          createdBy: ownerUserId
        });
      }

      const existingShare = await ShareLinkModel.findOne({
        pageId: root1.page._id,
        workspaceId: workspace._id,
        permission: 'view',
        isPublic: true
      })
        .lean()
        .exec();
      if (!existingShare) {
        await ShareLinkModel.create({
          pageId: root1.page._id,
          workspaceId: workspace._id,
          token: generateOpaqueToken(24),
          permission: 'view',
          isPublic: true,
          expiresAt: null,
          createdBy: ownerUserId
        });
      }
    }

    await ensureSeedDatabase({
      workspaceId: workspace._id,
      userId: ownerUserId,
      name: 'Tasks',
      slug: 'tasks',
      description: 'Demo task tracker with board and calendar views.',
      icon: '✅',
      views: [
        { name: 'All tasks', type: 'table' },
        { name: 'Board', type: 'kanban', config: { group:'status' } },
        { name: 'Calendar', type: 'calendar', config: { date:'due' } }
      ],
      rows: [
        { title: 'Draft launch checklist', status: 'In progress', priority: 'High', due: '2026-12-20' },
        { title: 'Verify production environment', status: 'To do', priority: 'Medium', due: '2026-12-22' },
        { title: 'Share release notes', status: 'Done', priority: 'Low', due: '2026-12-18' }
      ]
    });

    await ensureSeedDatabase({
      workspaceId: workspace._id,
      userId: userIdsByEmail.get('member@conote.dev')!,
      name: 'Reading list',
      slug: 'reading-list',
      description: 'Books and articles the team is reading.',
      icon: '📚',
      views: [{ name: 'Gallery', type: 'gallery' }],
      rows: [
        { title: 'Designing Data-Intensive Applications', status: 'Reading', author: 'Martin Kleppmann' },
        { title: 'Shape Up', status: 'Queued', author: 'Ryan Singer' }
      ]
    });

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
