import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { ViewConfigSchema, type DatabaseProperty, type DatabaseResult } from '@conote/contracts';
import { withOptionalTransaction } from '../../db/transaction.js';
import { AppError } from '../../middleware/errorHandler.js';
import { WORKSPACE_PERMISSIONS as roles } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { BlockModel } from '../blocks/blocks.model.js';
import { generateOrderKeyBetween, isValidOrderKey } from '../blocks/fractionalOrder.js';
import { PageModel, toPageDto } from '../pages/pages.model.js';
import { buildConditions, defaults, field, invalid, validateCells } from './databases.query.js';
import type {
  CreateDatabaseBody,
  CreateDatabaseRowBody,
  CreateDatabaseViewBody,
  ListDatabaseRowsQuery,
  UpdateDatabaseRowBody
} from './databases.schema.js';
import {
  DatabaseModel,
  DatabaseRowModel,
  DatabaseViewModel,
  toDatabaseDto,
  toDatabaseRowDto,
  toDatabaseViewDto,
  type DatabaseLean
} from './databases.model.js';

function changed(db: DatabaseLean, trash = false) {
  const workspaceId = String(db.workspaceId);
  const emitter = getRealtimeBroadcaster();
  emitter.emitWorkspaceEvent(workspaceId, 'server:database_updated', {
    workspaceId,
    databaseId: String(db._id)
  });
  if (trash) emitter.emitWorkspaceEvent(workspaceId, 'server:trash_updated', { workspaceId });
}

async function access(id: string, userId: string, permission = roles.EDIT_CONTENT, isDeleted = false) {
  const db = await DatabaseModel.findOne({ _id: id, isDeleted }).lean<DatabaseLean>();
  if (!db) throw new AppError('Database not found', 404, 'DATABASE_NOT_FOUND');
  const { workspace } = await assertWorkspaceAccess(String(db.workspaceId), userId, permission);
  if (workspace.isArchived && permission !== roles.VIEW_WORKSPACE) invalid('Workspace is archived');
  return db;
}

async function notifyRowPage(workspaceId: string, pageId: string, event: 'created' | 'updated') {
  const page = await PageModel.findOne({ _id: pageId, workspaceId, isDeleted: false });
  if (page) getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:page_' + event, {
    workspaceId, page: toPageDto(page)
  });
}

async function columnsFor(db: DatabaseLean): Promise<DatabaseProperty[]> {
  if (db.columns) return db.columns;
  // Infer columns for pre-schema rows, including the original demo databases.
  const sample = await DatabaseRowModel.find({ databaseId: db._id, isDeleted: false }).limit(100).lean();
  if (!sample.length) return defaults;
  const keys = new Set(['title', ...sample.flatMap((r) => Object.keys(r.properties ?? {}))]);
  return [...keys]
    .filter((k) => /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(k) && !(k in Object.prototype))
    .slice(0, 64)
    .map((id) => {
      const values = sample.map((r) => r.properties?.[id]).filter((v) => v != null);
      const name = id[0].toUpperCase() + id.slice(1);
      if (id === 'status')
        return {
          id,
          name,
          type: 'status',
          options: [...new Set(values.map(String))].map((name) => ({ name, color: '#397662' }))
        };
      const type =
        id === 'title'
          ? 'title'
          : id === 'due'
            ? 'date'
            : typeof values[0] === 'number'
              ? 'number'
              : typeof values[0] === 'boolean'
                ? 'checkbox'
                : 'text';
      return { id, name, type };
    });
}

export async function listDatabases(workspaceId: string, userId: string, isDeleted = false) {
  await assertWorkspaceAccess(workspaceId, userId, roles.VIEW_WORKSPACE);
  const items = await DatabaseModel.find({ workspaceId, isDeleted })
    .sort({ orderIndex: 1, createdAt: 1 })
    .lean();
  return items.map(toDatabaseDto);
}

export async function createDatabase(workspaceId: string, userId: string, input: CreateDatabaseBody) {
  const { workspace } = await assertWorkspaceAccess(workspaceId, userId, roles.EDIT_CONTENT);
  if (workspace.isArchived) invalid('Workspace is archived');
  const base = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 52);
  const db = await withOptionalTransaction(async (session) => {
    const created = await new DatabaseModel({
      ...input,
      workspaceId,
      slug: base + '-' + randomUUID(),
      columns: input.columns ?? defaults,
      createdBy: userId,
      updatedBy: userId
    }).save({ session });
    await new DatabaseViewModel({
      databaseId: created._id,
      name: 'Table',
      type: 'table',
      createdBy: userId,
      updatedBy: userId
    }).save({ session });
    return created;
  });
  changed(db);
  return toDatabaseDto(db);
}

export async function getDatabaseWithRows(
  databaseId: string,
  userId: string,
  query: ListDatabaseRowsQuery
): Promise<DatabaseResult> {
  const db = await access(databaseId, userId, roles.VIEW_WORKSPACE);
  const columns = await columnsFor(db);
  const views = (
    await DatabaseViewModel.find({ databaseId, isDeleted: false })
      .sort({ orderIndex: 1, createdAt: 1 })
      .lean()
  ).map(toDatabaseViewDto);
  const view = views.find((v) => v.id === query.viewId);
  if (query.viewId && !view) invalid('View unavailable');
  const parsed = ViewConfigSchema.safeParse(view?.config ?? {});
  const config = parsed.success ? parsed.data : {};
  const conditions = buildConditions(columns, config);
  const filter = {
    databaseId: new Types.ObjectId(databaseId),
    isDeleted: false,
    ...(conditions.length && { $and: conditions })
  };
  const sort = columns.find((c) => c.id === config.sort);
  const path = sort ? field(sort) : 'orderKey';
  const direction = sort && config.descending ? -1 : 1;
  const sortKey =
    sort?.type === 'date'
      ? { $ifNull: ['$' + path + '.start', '$' + path] }
      : sort?.type === 'multi-select'
        ? { $arrayElemAt: ['$' + path, 0] }
        : '$' + path;
  const expression = { $ifNull: [sortKey, null] };
  const pipeline = DatabaseRowModel.aggregate().match(filter);
  if (query.cursor) {
    const [anchor] = await DatabaseRowModel.aggregate()
      .match({ ...filter, _id: new Types.ObjectId(query.cursor) })
      .project({ value: expression });
    if (!anchor) throw new AppError('Rows changed. Refresh the view.', 409, 'VERSION_CONFLICT');
    const value = { $literal: anchor.value };
    pipeline.match({
      $expr: {
        $or: [
          { [direction === 1 ? '$gt' : '$lt']: [expression, value] },
          { $and: [{ $eq: [expression, value] }, { $gt: ['$_id', anchor._id] }] }
        ]
      }
    });
  }
  if (sort) pipeline.addFields({ sortValue: expression }).sort({ sortValue: direction, _id: 1 });
  else pipeline.sort({ orderKey: 1, _id: 1 });
  if (!query.cursor && query.page > 1) pipeline.skip((query.page - 1) * query.limit);
  const [rows, total] = await Promise.all([
    pipeline.limit(query.limit + 1),
    DatabaseRowModel.countDocuments(filter)
  ]);
  return {
    database: { ...toDatabaseDto(db), columns },
    views,
    total,
    rows: rows.slice(0, query.limit).map(toDatabaseRowDto),
    nextCursor: rows.length > query.limit ? String(rows[query.limit - 1]._id) : null
  };
}

export async function updateDatabase(id: string, userId: string, input: Partial<CreateDatabaseBody>) {
  const db = await access(id, userId);
  const old = await columnsFor(db);
  const removed = input.columns ? old.filter((c) => !input.columns!.some((next) => next.id === c.id)) : [];
  if (input.columns?.some((c) => old.some((p) => c.id === p.id && c.type !== p.type)))
    invalid('Property types cannot be changed in place');
  const result = await withOptionalTransaction(async (session) => {
    const saved = await DatabaseModel.findOneAndUpdate(
      { _id: id, isDeleted: false, updatedAt: db.updatedAt },
      { $set: { ...input, updatedBy: userId } },
      { returnDocument: 'after', session }
    );
    if (!saved) throw new AppError('Reload database properties', 409, 'VERSION_CONFLICT');
    if (removed.length) {
      const ids = removed.map((c) => c.id);
      await DatabaseRowModel.updateMany(
        { databaseId: id },
        { $unset: Object.fromEntries(ids.map((k) => ['properties.' + k, 1])), $inc: { version: 1 } },
        { session: session ?? undefined }
      );
      const views = await DatabaseViewModel.find({ databaseId: id, isDeleted: false }).session(session);
      for (const view of views) {
        const config = ViewConfigSchema.parse(view.config);
        config.groups?.forEach((g) => {
          g.rules = g.rules.filter((r) => !ids.includes(r.field));
        });
        for (const key of ['date', 'group', 'sort', 'cover'] as const)
          if (ids.includes(config[key] ?? '')) delete config[key];
        view.config = config;
        await view.save({ session });
      }
    }
    return saved;
  });
  changed(db);
  return toDatabaseDto(result);
}

export async function deleteDatabase(id: string, userId: string, restore = false) {
  const db = await access(id, userId, roles.EDIT_CONTENT, restore);
  await DatabaseModel.updateOne(
    { _id: id, isDeleted: restore },
    { $set: { isDeleted: !restore, deletedAt: restore ? null : new Date(), updatedBy: userId } }
  );
  changed(db, true);
}

export async function getDatabaseRow(databaseId: string, rowId: string, userId: string) {
  const db = await access(databaseId, userId, roles.VIEW_WORKSPACE);
  const row = await DatabaseRowModel.findOne({ _id: rowId, databaseId, isDeleted: false });
  if (!row) throw new AppError('Row not found', 404, 'DATABASE_ROW_NOT_FOUND');
  return { database: { ...toDatabaseDto(db), columns: await columnsFor(db) }, row: toDatabaseRowDto(row) };
}

async function position(databaseId: string, beforeId?: string | null, rowId?: string) {
  const filter = { databaseId, isDeleted: false };
  const next = beforeId ? await DatabaseRowModel.findOne({ ...filter, _id: beforeId }) : null;
  if (beforeId && !next) invalid('Destination not found');
  const prev = await DatabaseRowModel.findOne({
    ...filter,
    ...(rowId && { _id: { $ne: rowId } }),
    ...(next && { orderKey: { $lt: next.orderKey } })
  }).sort({ orderKey: -1 });
  return generateOrderKeyBetween(prev?.orderKey ?? null, next?.orderKey ?? null);
}

export async function createDatabaseRow(databaseId: string, userId: string, input: CreateDatabaseRowBody) {
  const db = await access(databaseId, userId);
  const workspaceId = String(db.workspaceId);
  const source = input.duplicateId ? (await getDatabaseRow(databaseId, input.duplicateId, userId)).row : null;
  const properties = { ...source?.properties, ...input.properties };
  await validateCells(await columnsFor(db), properties, workspaceId);
  if (input.duplicateId && input.pageId) invalid('Duplicate into a new page');
  if (input.pageId && !(await PageModel.exists({ _id: input.pageId, workspaceId, isDeleted: false })))
    invalid('Page unavailable');
  if (input.pageId && await DatabaseRowModel.exists({ pageId: input.pageId, isDeleted: false })) {
    invalid('Page is already linked to a row');
  }
  const orderKey = await position(databaseId);
  const result = await withOptionalTransaction(async (session) => {
    const pageId =
      input.pageId ??
      (
        await new PageModel({ workspaceId, title: properties.title || 'Untitled', createdBy: userId }).save({
          session
        })
      )._id;
    if (source?.pageId) {
      const blocks = await BlockModel.find({ workspaceId, pageId: source.pageId, isDeleted: false })
        .session(session)
        .lean();
      await BlockModel.insertMany(
        blocks.map(({ content, type, properties, orderKey }) => ({
          pageId,
          workspaceId,
          content,
          type,
          properties,
          orderKey,
          createdBy: userId,
          updatedBy: userId
        })),
        { session: session ?? undefined }
      );
    }
    return new DatabaseRowModel({
      databaseId,
      pageId,
      properties,
      orderKey,
      createdBy: userId,
      updatedBy: userId
    }).save({ session });
  });
  changed(db);
  if (!input.pageId) await notifyRowPage(workspaceId, String(result.pageId), 'created');
  return toDatabaseRowDto(result);
}

export async function updateDatabaseRow(
  databaseId: string,
  rowId: string,
  userId: string,
  input: UpdateDatabaseRowBody,
  remove = false
) {
  const db = await access(databaseId, userId);
  const workspaceId = String(db.workspaceId);
  const { row } = await getDatabaseRow(databaseId, rowId, userId);
  if (input.expectedVersion !== row.version)
    throw new AppError('Row changed. Refresh and retry.', 409, 'VERSION_CONFLICT');
  await validateCells(await columnsFor(db), input.properties ?? {}, workspaceId);
  const properties = { ...row.properties, ...input.properties };
  const orderKey =
    input.beforeId !== undefined
      ? await position(databaseId, input.beforeId, rowId)
      : (input.orderKey ?? row.orderKey);
  if (!isValidOrderKey(orderKey)) invalid('Invalid order');
  const result = await withOptionalTransaction(async (session) => {
    const pageId = row.pageId ?? new Types.ObjectId();
    const updated = await DatabaseRowModel.findOneAndUpdate(
      { _id: rowId, databaseId, isDeleted: false, version: input.expectedVersion },
      {
        $set: {
          pageId,
          properties,
          orderKey,
          updatedBy: userId,
          ...(remove && { isDeleted: true, deletedAt: new Date() })
        },
        $inc: { version: 1 }
      },
      { returnDocument: 'after', session }
    );
    if (!updated)
      throw new AppError('This row changed. Review the latest values and retry.', 409, 'VERSION_CONFLICT');
    const title = properties.title || 'Untitled';
    if (!row.pageId && !remove)
      await new PageModel({ _id: pageId, workspaceId, title, createdBy: userId }).save({ session });
    else if (input.properties?.title !== undefined)
      await PageModel.updateOne(
        { _id: pageId, workspaceId, isDeleted: false },
        { title },
        { session: session ?? undefined }
      );
    return updated;
  });
  changed(db);
  if (!remove && (!row.pageId || input.properties?.title !== undefined)) {
    await notifyRowPage(workspaceId, String(result.pageId), row.pageId ? 'updated' : 'created');
  }
  return toDatabaseRowDto(result);
}

export async function deleteDatabaseRow(
  databaseId: string,
  rowId: string,
  userId: string,
  expectedVersion: number
) {
  await updateDatabaseRow(databaseId, rowId, userId, { expectedVersion }, true);
}

export async function createDatabaseView(databaseId: string, userId: string, input: CreateDatabaseViewBody) {
  const db = await access(databaseId, userId);
  buildConditions(await columnsFor(db), input.config);
  const view = await DatabaseViewModel.create({ ...input, databaseId, createdBy: userId, updatedBy: userId });
  changed(db);
  return toDatabaseViewDto(view);
}

export async function updateDatabaseView(
  databaseId: string,
  viewId: string,
  userId: string,
  input: Partial<CreateDatabaseViewBody>,
  remove = false
) {
  const db = await access(databaseId, userId);
  if (input.config) buildConditions(await columnsFor(db), input.config);
  const view = await DatabaseViewModel.findOneAndUpdate(
    { _id: viewId, databaseId, isDeleted: false },
    { $set: { ...input, updatedBy: userId, ...(remove && { isDeleted: true, deletedAt: new Date() }) } },
    { returnDocument: 'after' }
  );
  if (!view) throw new AppError('View not found', 404, 'DATABASE_VIEW_NOT_FOUND');
  changed(db);
  return toDatabaseViewDto(view);
}

export async function deleteDatabaseView(databaseId: string, viewId: string, userId: string) {
  await updateDatabaseView(databaseId, viewId, userId, {}, true);
}

export async function purgeDatabase(id: string, userId?: string, cutoff?: Date) {
  const db = userId
    ? await access(id, userId, roles.MANAGE_SETTINGS, true)
    : await DatabaseModel.findOne({ _id: id, isDeleted: true, deletedAt: { $lte: cutoff } });
  if (!db) return;
  await withOptionalTransaction(async (session) => {
    const removed = await DatabaseModel.deleteOne({
      _id: id,
      isDeleted: true,
      deletedAt: db.deletedAt
    }).session(session);
    if (!removed.deletedCount) return;
    await DatabaseRowModel.deleteMany({ databaseId: id }).session(session);
    await DatabaseViewModel.deleteMany({ databaseId: id }).session(session);
  });
  changed(db, true);
}

export async function purgeTrashedDatabases(workspaceId: string, cutoff: Date) {
  const expired = await DatabaseModel.find({ workspaceId, isDeleted: true, deletedAt: { $lte: cutoff } })
    .limit(50)
    .select('_id');
  for (const item of expired) await purgeDatabase(String(item._id), undefined, cutoff);
}
