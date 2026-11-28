import type { NextFunction, Request, Response } from 'express';
import type { ExportPageQuery } from '@conote/contracts';
import { exportPage } from './exports.service.js';

export async function exportPageHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as ExportPageQuery;
    const result = await exportPage(req.params.id, req.user!.id, query.format);

    if (result.format === 'markdown') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
      res.status(200).send(result.markdown);
      return;
    }

    res.status(200).json({
      success: true,
      data: result.data
    });
  } catch (error) {
    next(error);
  }
}
