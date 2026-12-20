import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler.js';
import type {
  CreateDatabaseBody,
  CreateDatabaseRowBody,
  CreateDatabaseViewBody,
  ListDatabaseRowsQuery,
  UpdateDatabaseRowBody
} from './databases.schema.js';
import {
  createDatabase,
  createDatabaseRow,
  createDatabaseView,
  deleteDatabase,
  deleteDatabaseRow,
  deleteDatabaseView,
  purgeDatabase,
  getDatabaseRow,
  getDatabaseWithRows,
  listDatabases,
  updateDatabase,
  updateDatabaseRow,
  updateDatabaseView
} from './databases.service.js';

export async function listDatabasesHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const databases = await listDatabases(req.params.wId, req.user.id, req.query.trash === 'true');
    res.status(200).json({ success: true, data: databases });
  } catch (error) {
    next(error);
  }
}

export async function createDatabaseHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const database = await createDatabase(req.params.wId, req.user.id, req.body as CreateDatabaseBody);
    res.status(201).json({ success: true, data: database });
  } catch (error) {
    next(error);
  }
}

export async function getDatabaseWithRowsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const result = await getDatabaseWithRows(
      req.params.id,
      req.user.id,
      req.query as unknown as ListDatabaseRowsQuery
    );
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function updateDatabaseHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const database = await updateDatabase(
      req.params.id,
      req.user.id,
      req.body as Partial<CreateDatabaseBody>
    );
    res.status(200).json({ success: true, data: database });
  } catch (error) {
    next(error);
  }
}

export async function deleteDatabaseHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    await deleteDatabase(req.params.id, req.user.id);
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (error) {
    next(error);
  }
}

export async function createDatabaseRowHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const row = await createDatabaseRow(req.params.id, req.user.id, req.body as CreateDatabaseRowBody);
    res.status(201).json({ success: true, data: row });
  } catch (error) {
    next(error);
  }
}

export async function updateDatabaseRowHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const row = await updateDatabaseRow(
      req.params.id,
      req.params.rowId,
      req.user.id,
      req.body as UpdateDatabaseRowBody
    );
    res.status(200).json({ success: true, data: row });
  } catch (error) {
    next(error);
  }
}

export async function deleteDatabaseRowHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    await deleteDatabaseRow(req.params.id, req.params.rowId, req.user.id, req.body.expectedVersion);
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (error) {
    next(error);
  }
}

export async function createDatabaseViewHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const view = await createDatabaseView(req.params.id, req.user.id, req.body as CreateDatabaseViewBody);
    res.status(201).json({ success: true, data: view });
  } catch (error) {
    next(error);
  }
}

export async function updateDatabaseViewHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const view = await updateDatabaseView(
      req.params.id,
      req.params.viewId,
      req.user.id,
      req.body as Partial<CreateDatabaseViewBody>
    );
    res.status(200).json({ success: true, data: view });
  } catch (error) {
    next(error);
  }
}

export async function deleteDatabaseViewHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    await deleteDatabaseView(req.params.id, req.params.viewId, req.user.id);
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (error) {
    next(error);
  }
}

export async function restoreDatabaseHandler(req: Request, res: Response, next: NextFunction) {
  try {
    await deleteDatabase(req.params.id, req.user!.id, true);
    res.json({ success: true, data: { restored: true } });
  } catch (error) {
    next(error);
  }
}
export async function getRowHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ success: true, data: await getDatabaseRow(req.params.id, req.params.rowId, req.user!.id) });
  } catch (error) {
    next(error);
  }
}

export async function purgeDatabaseHandler(req: Request, res: Response, next: NextFunction) {
  try {
    await purgeDatabase(req.params.id, req.user!.id);
    res.json({ success: true, data: { deleted: true } });
  } catch (error) {
    next(error);
  }
}
