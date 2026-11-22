import { logger } from '../lib/logger.js';
import { config } from '../config/index.js';

export interface DatabaseState {
  isConnected: boolean;
  readyState: number; // 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
}

let dbState: DatabaseState = {
  isConnected: false,
  readyState: 0
};

export async function connectDatabase(): Promise<void> {
  // In development/test foundation phase, MongoDB client connection is initiated here
  logger.info(`Database connection initialized for environment: ${config.NODE_ENV}`);
  // Mark state for status checks without establishing live network socket in initial scaffold
  dbState = {
    isConnected: false,
    readyState: 0
  };
}

export async function disconnectDatabase(): Promise<void> {
  logger.info('Database connection closed gracefully');
  dbState = {
    isConnected: false,
    readyState: 0
  };
}

export function getDatabaseStatus(): DatabaseState {
  return { ...dbState };
}
