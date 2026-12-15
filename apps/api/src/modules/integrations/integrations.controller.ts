import type { NextFunction, Request, Response } from 'express';
import { importChatIntoWorkspace } from './integrations.service.js';
import { ChatImportBodySchema } from './integrations.schema.js';

export async function importChatHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await importChatIntoWorkspace(req.user!.id, req.body);
    res.status(201).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
