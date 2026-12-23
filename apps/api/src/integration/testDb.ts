import mongoose from 'mongoose';
import { EmailCodeModel } from '../modules/auth/emailCode.model.js';
import { RefreshTokenModel } from '../modules/auth/refreshToken.model.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { BlockBatchReceiptModel } from '../modules/blocks/blockBatchReceipt.model.js';
import { BlockModel } from '../modules/blocks/blocks.model.js';
import { CommentModel } from '../modules/comments/comments.model.js';
import {
  DatabaseModel,
  DatabaseRowModel,
  DatabaseViewModel
} from '../modules/databases/databases.model.js';
import { BoardLayoutModel } from '../modules/board/board.model.js';
import { WorkspaceInviteModel } from '../modules/invites/invites.model.js';
import { PageTemplateModel } from '../modules/templates/templates.model.js';
import { ImportRecordModel } from '../modules/imports/imports.model.js';
import { ChatImportRecordModel } from '../modules/integrations/chatImportRecord.model.js';
import { NotificationModel } from '../modules/notifications/notifications.model.js';
import { PageModel } from '../modules/pages/pages.model.js';
import { ShareLinkModel } from '../modules/sharing/sharing.model.js';
import { UserModel } from '../modules/users/users.model.js';
import { UserWorkspacePreferencesModel } from '../modules/users/userWorkspacePreferences.model.js';
import { VersionSnapshotModel } from '../modules/versions/versions.model.js';
import {
  WorkspaceMembershipModel,
  WorkspaceModel
} from '../modules/workspaces/workspaces.model.js';

const DEFAULT_TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/conote_test';
const FORBIDDEN_DB_NAMES = new Set(['conote_dev', 'conote', 'admin', 'local', 'config']);

export function extractMongoDatabaseName(uri: string): string {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('Invalid MongoDB URI provided for integration tests');
  }

  if (parsed.protocol !== 'mongodb:' && parsed.protocol !== 'mongodb+srv:') {
    throw new Error('Integration test URI must use mongodb:// or mongodb+srv://');
  }

  const dbName = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  return dbName;
}

export function assertSafeTestMongoUri(uri: string): string {
  const dbName = extractMongoDatabaseName(uri);
  if (
    !dbName ||
    FORBIDDEN_DB_NAMES.has(dbName.toLowerCase()) ||
    (!dbName.endsWith('_test') && dbName !== 'conote_test')
  ) {
    throw new Error(
      `Refusing to run integration tests against non-test database "${dbName || '<empty>'}". ` +
        'Set MONGO_TEST_URI to a dedicated "*_test" database (default: mongodb://127.0.0.1:27017/conote_test).'
    );
  }
  return uri;
}

export function resolveSafeTestMongoUri(): string {
  const candidate = process.env.MONGO_TEST_URI?.trim() || DEFAULT_TEST_MONGO_URI;
  return assertSafeTestMongoUri(candidate);
}

export async function connectTestDatabase(): Promise<string> {
  const uri = resolveSafeTestMongoUri();
  process.env.MONGO_URI = uri;

  const { connectDatabase } = await import('../db/connection.js');
  await connectDatabase();

  const actualDbName = mongoose.connection.db?.databaseName ?? '';
  if (!actualDbName || (!actualDbName.endsWith('_test') && actualDbName !== 'conote_test')) {
    await mongoose.disconnect().catch(() => undefined);
    throw new Error(`Connected database "${actualDbName}" failed test-database isolation guard`);
  }

  // Ensure schema-defined unique and TTL indexes exist before assertions run.
  await Promise.all([
    UserModel.syncIndexes(),
    UserWorkspacePreferencesModel.syncIndexes(),
    EmailCodeModel.syncIndexes(),
    SessionModel.syncIndexes(),
    RefreshTokenModel.syncIndexes(),
    WorkspaceModel.syncIndexes(),
    WorkspaceMembershipModel.syncIndexes(),
    PageModel.syncIndexes(),
    BlockModel.syncIndexes(),
    CommentModel.syncIndexes(),
    ShareLinkModel.syncIndexes(),
    VersionSnapshotModel.syncIndexes(),
    NotificationModel.syncIndexes(),
    ImportRecordModel.syncIndexes(),
    WorkspaceInviteModel.syncIndexes(),
    PageTemplateModel.syncIndexes(),
    BoardLayoutModel.syncIndexes()
  ]);

  return actualDbName;
}

export async function clearTestDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 1) return;

  await Promise.all([
    BlockBatchReceiptModel.deleteMany({}).exec(),
    mongoose.connection.db!.collection('attachments.files').deleteMany({}),
    mongoose.connection.db!.collection('attachments.chunks').deleteMany({}),
    DatabaseRowModel.deleteMany({}).exec(),
    DatabaseViewModel.deleteMany({}).exec(),
    DatabaseModel.deleteMany({}).exec(),
    ChatImportRecordModel.deleteMany({}).exec(),
    ImportRecordModel.deleteMany({}).exec(),
    WorkspaceInviteModel.deleteMany({}).exec(),
    PageTemplateModel.deleteMany({}).exec(),
    BoardLayoutModel.deleteMany({}).exec(),
    NotificationModel.deleteMany({}).exec(),
    VersionSnapshotModel.deleteMany({}).exec(),
    ShareLinkModel.deleteMany({}).exec(),
    CommentModel.deleteMany({}).exec(),
    BlockModel.deleteMany({}).exec(),
    PageModel.deleteMany({}).exec(),
    WorkspaceMembershipModel.deleteMany({}).exec(),
    WorkspaceModel.deleteMany({}).exec(),
    UserWorkspacePreferencesModel.deleteMany({}).exec(),
    RefreshTokenModel.deleteMany({}).exec(),
    EmailCodeModel.deleteMany({}).exec(),
    SessionModel.deleteMany({}).exec(),
    UserModel.deleteMany({}).exec()
  ]);
}

export async function disconnectTestDatabase(): Promise<void> {
  const { disconnectDatabase } = await import('../db/connection.js');
  await disconnectDatabase();
}
