import type { Request, Response } from 'express';

export const notFoundHandler = (req: Request, res: Response): void => {
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `The requested resource '${req.originalUrl}' does not exist on this server`,
      timestamp: new Date().toISOString(),
      path: req.originalUrl
    }
  });
};
