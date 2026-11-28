import type { NextFunction, Request, Response } from 'express';
import type { WorkspaceSearchRequest } from '@conote/contracts';
import { searchWorkspace } from './search.service.js';

export async function searchWorkspaceHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as WorkspaceSearchRequest;
    const result = await searchWorkspace(req.params.id, req.user!.id, query);
    res.status(200).json({
      success: true,
      data: result.items,
      meta: result.meta
    });
  } catch (error) {
    next(error);
  }
}
