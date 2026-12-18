import type { NextFunction, Request, Response } from 'express';
import { issueYjsTicket } from './yjs-ticket.service.js';

export async function issueYjsTicketHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await issueYjsTicket(req.params.id, req.user!.id, {
      ...(req.user!.sessionId ? { sessionId: req.user!.sessionId } : {})
    });
    res.status(201).json({
      success: true,
      data
    });
  } catch (error) {
    next(error);
  }
}
