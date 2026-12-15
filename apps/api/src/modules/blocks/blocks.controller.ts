import type { PageBlockBatch } from '@conote/contracts';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler.js';
import { applyPageBlockBatch, getPageBlockEditingCapabilities } from './blockBatch.service.js';
import type { CreateBlockBody, MoveBlockBody, UpdateBlockBody } from './blocks.schema.js';
import {
  createBlock,
  listPageBlocks,
  moveBlock,
  softDeleteBlock,
  updateBlock
} from './blocks.service.js';

export async function listPageBlocksHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const blocks = await listPageBlocks(req.params.id, req.user.id);
    res.status(200).json({
      success: true,
      data: blocks
    });
  } catch (error) {
    next(error);
  }
}

export async function getPageBlockEditingCapabilitiesHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const data = await getPageBlockEditingCapabilities(req.params.id, req.user.id);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function applyPageBlockBatchHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const data = await applyPageBlockBatch(req.params.id, req.user.id, req.body as PageBlockBatch);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function createBlockHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const block = await createBlock(req.params.id, req.user.id, req.body as CreateBlockBody);
    res.status(201).json({
      success: true,
      data: block
    });
  } catch (error) {
    next(error);
  }
}

export async function updateBlockHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const block = await updateBlock(req.params.id, req.user.id, req.body as UpdateBlockBody);
    res.status(200).json({
      success: true,
      data: block
    });
  } catch (error) {
    next(error);
  }
}

export async function moveBlockHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const block = await moveBlock(req.params.id, req.user.id, req.body as MoveBlockBody);
    res.status(200).json({
      success: true,
      data: block
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteBlockHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const bodyVersion = (req.body as { expectedVersion?: number } | undefined)?.expectedVersion;
    const queryVersion = (req.query as { expectedVersion?: number } | undefined)?.expectedVersion;
    const expectedVersion = bodyVersion ?? queryVersion;

    if (expectedVersion === undefined) {
      throw new AppError('expectedVersion is required to delete a block', 400, 'VALIDATION_ERROR', [
        { field: 'expectedVersion', message: 'expectedVersion is required', code: 'custom' }
      ]);
    }

    const result = await softDeleteBlock(req.params.id, req.user.id, expectedVersion);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
