import type { NextFunction, Request, Response } from 'express';
import type { CreateCommentBody, UpdateCommentBody } from './comments.schema.js';
import {
  createBlockComment,
  deleteComment,
  listBlockComments,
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

export async function createBlockCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const comment = await createBlockComment(
      req.params.id,
      req.user!.id,
      req.body as CreateCommentBody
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
      req.body as UpdateCommentBody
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
