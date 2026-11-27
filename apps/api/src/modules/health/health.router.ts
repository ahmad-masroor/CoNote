import { Router, type Request, type Response } from 'express';
import { config } from '../../config/index.js';
import { getDatabaseStatus } from '../../db/connection.js';

export const healthRouter = Router();

export function livenessHandler(_req: Request, res: Response): void {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'conote-api',
      version: '0.1.0',
      environment: config.NODE_ENV,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString()
    }
  });
}

export function readinessHandler(_req: Request, res: Response): void {
  const database = getDatabaseStatus();
  const isReady = database.isConnected;

  res.status(isReady ? 200 : 503).json({
    success: isReady,
    data: {
      status: isReady ? 'ready' : 'not_ready',
      checks: { database: database.status },
      timestamp: new Date().toISOString()
    }
  });
}

// Keep the original health URLs as liveness checks for compatibility.
healthRouter.get(['/', '/live'], livenessHandler);
healthRouter.get('/ready', readinessHandler);
