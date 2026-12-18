import type { NextFunction, Request, Response } from 'express';
import type { CreateVersionRequest, PaginationQuery, UpdateVersionRequest } from '@conote/contracts';
import {
  createPageVersion,
  getPageVersionById,
  listPageVersions,
  renamePageVersion,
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
      req.body as CreateVersionRequest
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

export async function renamePageVersionHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const version = await renamePageVersion(
      req.params.id,
      req.user!.id,
      req.body as UpdateVersionRequest
    );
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
