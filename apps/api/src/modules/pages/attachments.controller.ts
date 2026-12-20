import { pipeline } from 'node:stream/promises';
import type { NextFunction, Request, Response } from 'express';
import { saveAttachment, readAttachment } from './attachments.service.js';

export async function upload(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await saveAttachment(req.params.id, req.user!.id, req.body);
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}
export async function download(req: Request, res: Response, next: NextFunction) {
  try {
    const { stream, mime } = await readAttachment(req.params.id, req.user!.id, req.params.fileId);
    res.set({
      'Content-Type': mime,
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store'
    });
    await pipeline(stream, res);
  } catch (error) {
    if (!res.headersSent) next(error);
  }
}
