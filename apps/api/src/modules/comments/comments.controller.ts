import type { NextFunction, Request, Response } from 'express';
import type {
  CreateCommentRequest,
  ListPageCommentsQuery,
  UpdateCommentRequest
} from '@conote/contracts';
import {
  createBlockComment,
  deleteComment,
  getWorkspaceUnresolvedCommentCounts,
  listBlockComments,
  listPageComments,
  updateComment
} from './comments.service.js';

export async function listBlockCommentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const comments = await listBlockComments(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: comments
    });
  } catch (error) {
    next(error);
  }
}

export async function listPageCommentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await listPageComments(
      req.params.id,
      req.user!.id,
      req.query as unknown as ListPageCommentsQuery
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

export async function getWorkspaceUnresolvedCommentCountsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const counts = await getWorkspaceUnresolvedCommentCounts(req.params.wId, req.user!.id);
    res.status(200).json({
      success: true,
      data: counts
    });
  } catch (error) {
    next(error);
  }
}

export async function createBlockCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const comment = await createBlockComment(
      req.params.id,
      req.user!.id,
      req.body as CreateCommentRequest
    );
    res.status(201).json({
      success: true,
      data: comment
    });
  } catch (error) {
    next(error);
  }
}

export async function updateCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const comment = await updateComment(
      req.params.id,
      req.user!.id,
      req.body as UpdateCommentRequest
    );
    res.status(200).json({
      success: true,
      data: comment
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await deleteComment(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
