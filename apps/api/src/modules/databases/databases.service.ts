import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import type {
  Database,
  DatabaseRow,
  DatabaseView,
  DatabaseViewTypeEnum
} from '@conote/contracts';
import type {
  CreateDatabaseBody,
  CreateDatabaseRowBody,
  CreateDatabaseViewBody,
  ListDatabaseRowsQuery,
  UpdateDatabaseRowBody
} from './databases.schema.js';
import { AppError } from '../../middleware/errorHandler.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { DatabaseModel, toDatabaseDto, type DatabaseLean } from './databases.model.js';
import {
  DatabaseRowModel,
  toDatabaseRowDto,
  type DatabaseRowLean
} from './databases.model.js';
import {
  DatabaseViewModel,
  toDatabaseViewDto,
  type DatabaseViewLean
} from './databases.model.js';

export async function listDatabases(
  workspaceId: string,
  userId: string
): Promise<Database[]> {
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const databases = await DatabaseModel.find({
    workspaceId,
    isDeleted: false
  })
    .sort({ orderIndex: 1, createdAt: 1 })
    .lean<DatabaseLean[]>()
    .exec();

  return databases.map(toDatabaseDto);
}

export async function createDatabase(
  workspaceId: string,
  userId: string,
  input: CreateDatabaseBody
): Promise<Database> {
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const slug = input.name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 52) || 'database';

  const created = await DatabaseModel.create({
    workspaceId,
    name: input.name.trim(),
    slug,
    description: input.description ?? null,
    icon: input.icon ?? null,
    coverUrl: input.coverUrl ?? null,
    orderIndex: 0,
    isDeleted: false,
    deletedAt: null,
    createdBy: userId,
    updatedBy: userId
  });

  return toDatabaseDto(created.toObject() as DatabaseLean);
}

export async function getDatabaseWithRows(
  databaseId: string,
  userId: string,
  query: ListDatabaseRowsQuery
): Promise<{ database: Database; rows: DatabaseRow[]; views: DatabaseView[] }> {
  if (!mongoose.Types.ObjectId.isValid(databaseId)) {
    throw new AppError('Invalid database ID format', 400, 'VALIDATION_ERROR');
  }

  const database = await DatabaseModel.findById(databaseId).lean<DatabaseLean>().exec();
  if (!database || database.isDeleted) {
    throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  }

  await assertWorkspaceAccess(String(database.workspaceId), userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const views = await DatabaseViewModel.find({
    databaseId,
    isDeleted: false
  })
    .sort({ orderIndex: 1, createdAt: 1 })
    .lean<DatabaseViewLean[]>()
    .exec();

  let rows: DatabaseRowLean[] = await DatabaseRowModel.find({
    databaseId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<DatabaseRowLean[]>()
    .exec();

  const skip = (query.page - 1) * query.limit;
  const paginatedRows = rows.slice(skip, skip + query.limit);

  return {
    database: toDatabaseDto(database),
    rows: paginatedRows.map(toDatabaseRowDto),
    views: views.map(toDatabaseViewDto)
  };
}

export async function updateDatabase(
  databaseId: string,
  userId: string,
  input: Partial<CreateDatabaseBody>
): Promise<Database> {
  if (!mongoose.Types.ObjectId.isValid(databaseId)) {
    throw new AppError('Invalid database ID format', 400, 'VALIDATION_ERROR');
  }

  const existing = await DatabaseModel.findById(databaseId).lean<DatabaseLean>().exec();
  if (!existing || existing.isDeleted) {
    throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  }

  await assertWorkspaceAccess(String(existing.workspaceId), userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const updateFields: Record<string, unknown> = { updatedBy: userId };
  if (input.name !== undefined) updateFields.name = input.name.trim();
  if (input.description !== undefined) updateFields.description = input.description;
  if (input.icon !== undefined) updateFields.icon = input.icon;
  if (input.coverUrl !== undefined) updateFields.coverUrl = input.coverUrl;

  const updated = await DatabaseModel.findByIdAndUpdate(
    databaseId,
    { $set: updateFields },
    { new: true, runValidators: true }
  ).lean<DatabaseLean>().exec();

  if (!updated) {
    throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  }

  return toDatabaseDto(updated);
}

export async function deleteDatabase(
  databaseId: string,
  userId: string
): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(databaseId)) {
    throw new AppError('Invalid database ID format', 400, 'VALIDATION_ERROR');
  }

  const existing = await DatabaseModel.findById(databaseId).lean<DatabaseLean>().exec();
  if (!existing || existing.isDeleted) {
    throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  }

  await assertWorkspaceAccess(String(existing.workspaceId), userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  await DatabaseModel.findByIdAndUpdate(
    databaseId,
    { $set: { isDeleted: true, deletedAt: new Date(), updatedBy: userId } }
  ).exec();

  await DatabaseRowModel.updateMany(
    { databaseId, isDeleted: false },
    { $set: { isDeleted: true, deletedAt: new Date(), updatedBy: userId } }
  ).exec();

  await DatabaseViewModel.updateMany(
    { databaseId },
    { $set: { isDeleted: true, deletedAt: new Date(), updatedBy: userId } }
  ).exec();
}

export async function createDatabaseRow(
  databaseId: string,
  userId: string,
  input: CreateDatabaseRowBody
): Promise<DatabaseRow> {
  if (!mongoose.Types.ObjectId.isValid(databaseId)) {
    throw new AppError('Invalid database ID format', 400, 'VALIDATION_ERROR');
  }

  const database = await DatabaseModel.findById(databaseId).lean<DatabaseLean>().exec();
  if (!database || database.isDeleted) {
    throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  }

  await assertWorkspaceAccess(String(database.workspaceId), userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const lastRow = await DatabaseRowModel.findOne({
    databaseId,
    isDeleted: false
  })
    .sort({ orderKey: -1 })
    .lean<DatabaseRowLean>()
    .exec();

  const orderKey = lastRow ? `${lastRow.orderKey}0` : 'a0';

  const created = await DatabaseRowModel.create({
    databaseId,
    pageId: input.pageId ?? null,
    properties: input.properties ?? {},
    orderKey,
    version: 1,
    isDeleted: false,
    deletedAt: null,
    createdBy: userId,
    updatedBy: userId
  });

  return toDatabaseRowDto(created.toObject() as DatabaseRowLean);
}

async function requireDatabase(databaseId: string, userId: string, permission: Parameters<typeof assertWorkspaceAccess>[2]): Promise<DatabaseLean> {
  if (!mongoose.Types.ObjectId.isValid(databaseId)) {
    throw new AppError('Invalid database ID format', 400, 'VALIDATION_ERROR');
  }

  const database = await DatabaseModel.findById(databaseId).lean<DatabaseLean>().exec();
  if (!database || database.isDeleted) {
    throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  }

  await assertWorkspaceAccess(String(database.workspaceId), userId, permission);
  return database;
}

export async function updateDatabaseRow(
  databaseId: string,
  rowId: string,
  userId: string,
  input: UpdateDatabaseRowBody
): Promise<DatabaseRow> {
  if (!mongoose.Types.ObjectId.isValid(rowId)) {
    throw new AppError('Invalid ID format', 400, 'VALIDATION_ERROR');
  }

  await requireDatabase(databaseId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const existing = await DatabaseRowModel.findById(rowId).lean<DatabaseRowLean>().exec();
  if (!existing || existing.isDeleted || String(existing.databaseId) !== databaseId) {
    throw new AppError('Row not found', 404, 'DATABASE_ROW_NOT_FOUND');
  }

  const updateFields: Record<string, unknown> = { updatedBy: userId };
  if (input.properties !== undefined) updateFields.properties = input.properties;
  if (input.orderKey !== undefined) updateFields.orderKey = input.orderKey;

  const updated = await DatabaseRowModel.findByIdAndUpdate(
    rowId,
    { $set: updateFields },
    { new: true, runValidators: true }
  ).lean<DatabaseRowLean>().exec();

  if (!updated) {
    throw new AppError('Row not found', 404, 'DATABASE_ROW_NOT_FOUND');
  }

  return toDatabaseRowDto(updated);
}

export async function deleteDatabaseRow(
  databaseId: string,
  rowId: string,
  userId: string
): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(rowId)) {
    throw new AppError('Invalid ID format', 400, 'VALIDATION_ERROR');
  }

  await requireDatabase(databaseId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const existing = await DatabaseRowModel.findById(rowId).lean<DatabaseRowLean>().exec();
  if (!existing || existing.isDeleted || String(existing.databaseId) !== databaseId) {
    throw new AppError('Row not found', 404, 'DATABASE_ROW_NOT_FOUND');
  }

  await DatabaseRowModel.findByIdAndUpdate(
    rowId,
    { $set: { isDeleted: true, deletedAt: new Date(), updatedBy: userId } }
  ).exec();
}

export async function createDatabaseView(
  databaseId: string,
  userId: string,
  input: CreateDatabaseViewBody
): Promise<DatabaseView> {
  await requireDatabase(databaseId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const created = await DatabaseViewModel.create({
    databaseId,
    name: input.name.trim(),
    type: input.type,
    config: input.config ?? {},
    orderIndex: 0,
    createdBy: userId,
    updatedBy: userId
  });

  return toDatabaseViewDto(created.toObject() as unknown as DatabaseViewLean);
}

export async function updateDatabaseView(
  databaseId: string,
  viewId: string,
  userId: string,
  input: Partial<CreateDatabaseViewBody>
): Promise<DatabaseView> {
  if (!mongoose.Types.ObjectId.isValid(viewId)) {
    throw new AppError('Invalid ID format', 400, 'VALIDATION_ERROR');
  }

  await requireDatabase(databaseId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const existing = await DatabaseViewModel.findById(viewId).lean<DatabaseViewLean>().exec();
  if (!existing || existing.isDeleted || String(existing.databaseId) !== databaseId) {
    throw new AppError('View not found', 404, 'DATABASE_VIEW_NOT_FOUND');
  }

  const updateFields: Record<string, unknown> = { updatedBy: userId };
  if (input.name !== undefined) updateFields.name = input.name.trim();
  if (input.type !== undefined) updateFields.type = input.type;
  if (input.config !== undefined) updateFields.config = input.config;

  const updated = await DatabaseViewModel.findByIdAndUpdate(
    viewId,
    { $set: updateFields },
    { new: true, runValidators: true }
  ).lean<DatabaseViewLean>().exec();

  if (!updated) {
    throw new AppError('View not found', 404, 'DATABASE_VIEW_NOT_FOUND');
  }

  return toDatabaseViewDto(updated);
}

export async function deleteDatabaseView(
  databaseId: string,
  viewId: string,
  userId: string
): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(viewId)) {
    throw new AppError('Invalid ID format', 400, 'VALIDATION_ERROR');
  }

  await requireDatabase(databaseId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);

  const existing = await DatabaseViewModel.findById(viewId).lean<DatabaseViewLean>().exec();
  if (!existing || existing.isDeleted || String(existing.databaseId) !== databaseId) {
    throw new AppError('View not found', 404, 'DATABASE_VIEW_NOT_FOUND');
  }

  await DatabaseViewModel.findByIdAndUpdate(
    viewId,
    { $set: { isDeleted: true, deletedAt: new Date(), updatedBy: userId } }
  ).exec();
}
