import type { NextFunction, Request, Response } from 'express';
import type { CreatePageRequest, DuplicatePageRequest, ReorderPageRequest, UpdatePageRequest } from '@conote/contracts';
import { backlinks } from './backlinks.service.js';
import { AppError } from '../../middleware/errorHandler.js';
import type { GetPageQuery, ListPagesQuery } from './pages.schema.js';
import { duplicatePageForUser } from './pageDuplicate.service.js';
import {
  createPage,
  getPageByIdForUser,
  getWorkspacePageTree,
  listWorkspacePages,
  restorePageForUser,
  reorderPageForUser,
  softDeletePageForUser,
  updatePageForUser
} from './pages.service.js';

export async function createPageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const page = await createPage(req.params.wId, req.user.id, req.body as CreatePageRequest);
    res.status(201).json({
      success: true,
      data: page
    });
  } catch (error) {
    next(error);
  }
}

export async function listWorkspacePagesHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as ListPagesQuery;
    const { items, meta } = await listWorkspacePages(req.params.wId, query);
    res.status(200).json({
      success: true,
      data: items,
      meta
    });
  } catch (error) {
    next(error);
  }
}

export async function getWorkspacePageTreeHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const tree = await getWorkspacePageTree(req.params.wId);
    res.status(200).json({
      success: true,
      data: tree
    });
  } catch (error) {
    next(error);
  }
}

export async function getPageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const query = req.query as unknown as GetPageQuery;
    const { page } = await getPageByIdForUser(
      req.params.id,
      req.user.id,
      Boolean(query.includeDeleted)
    );
    res.status(200).json({
      success: true,
      data: page
    });
  } catch (error) {
    next(error);
  }
}

export async function updatePageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const page = await updatePageForUser(req.params.id, req.user.id, req.body as UpdatePageRequest);
    res.status(200).json({
      success: true,
      data: page
    });
  } catch (error) {
    next(error);
  }
}

export async function reorderPageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const page = await reorderPageForUser(
      req.params.id,
      req.user.id,
      req.body as ReorderPageRequest
    );
    res.status(200).json({ success: true, data: page });
  } catch (error) {
    next(error);
  }
}

export async function duplicatePageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const result = await duplicatePageForUser(
      req.params.id,
      req.user.id,
      req.body as DuplicatePageRequest
    );
    res.status(201).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function deletePageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const result = await softDeletePageForUser(req.params.id, req.user.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function restorePageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const result = await restorePageForUser(req.params.id, req.user.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function getBacklinksHandler(req:Request,res:Response,next:NextFunction) {
  try {
    res.json({success:true,data:await backlinks(req.params.id,req.user!.id)});
  } catch(error) { next(error); }
}
