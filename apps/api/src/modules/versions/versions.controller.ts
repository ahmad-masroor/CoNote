import type { NextFunction, Request, Response } from 'express';
import type { PaginationQuery } from '@conote/contracts';
import type { CreateVersionBody } from './versions.schema.js';
import {
  createPageVersion,
  getPageVersionById,
  listPageVersions,
  restorePageVersion
} from './versions.service.js';

export async function listPageVersionsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as PaginationQuery;
    const result = await listPageVersions(req.params.id, req.user!.id, query);
    res.status(200).json({
      success: true,
      data: result.items,
      meta: result.meta
    });
  } catch (error) {
    next(error);
  }
}

export async function createPageVersionHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const version = await createPageVersion(
      req.params.id,
      req.user!.id,
      req.body as CreateVersionBody
    );
    res.status(201).json({
      success: true,
      data: version
    });
  } catch (error) {
    next(error);
  }
}

export async function getPageVersionByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const version = await getPageVersionById(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: version
    });
  } catch (error) {
    next(error);
  }
}

export async function restorePageVersionHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restored = await restorePageVersion(req.params.id, req.params.vId, req.user!.id);
    res.status(200).json({
      success: true,
      data: restored
    });
  } catch (error) {
    next(error);
  }
}
