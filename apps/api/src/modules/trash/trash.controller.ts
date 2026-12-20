import type { NextFunction, Request, Response } from 'express';
import type { ListTrashQuery } from '@conote/contracts';
import {
  emptyTrashForUser,
  listTrashForUser,
  permanentlyDeletePageForUser
} from './trash.service.js';

export async function listTrashHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await listTrashForUser(
      req.params.wId,
      req.user!.id,
      req.query as unknown as ListTrashQuery
    );
    res.status(200).json({
      success: true,
      data: result.items,
      meta: result.meta
    });
  } catch (error) {
    next(error);
  }
}

export async function emptyTrashHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await emptyTrashForUser(req.params.wId, req.user!.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function permanentlyDeletePageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await permanentlyDeletePageForUser(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
