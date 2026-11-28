import mongoose from 'mongoose';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

export type DatabaseConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'disconnecting';

export interface DatabaseState {
  status: DatabaseConnectionStatus;
  isConnected: boolean;
  readyState: 0 | 1 | 2 | 3;
}

export class DatabaseConnectionError extends Error {
  constructor() {
    super('MongoDB connection failed');
    this.name = 'DatabaseConnectionError';
  }
}

let connectionAttempt: Promise<void> | null = null;
let disconnectionAttempt: Promise<void> | null = null;

function currentReadyState(): number {
  return mongoose.connection.readyState;
}

mongoose.connection.on('connected', () => {
  logger.info('MongoDB connection established');
});

mongoose.connection.on('disconnected', () => {
  logger.warn('MongoDB connection lost');
});

mongoose.connection.on('error', () => {
  // Mongoose errors may contain host details or credentials from the URI.
  logger.error('MongoDB connection error');
});

export async function connectDatabase(): Promise<void> {
  if (currentReadyState() === 1) return;
  if (connectionAttempt) return connectionAttempt;
  if (disconnectionAttempt) await disconnectionAttempt;

  // Another caller may have started connecting while this call waited for shutdown.
  if (currentReadyState() === 1) return;
  if (connectionAttempt) return connectionAttempt;

  if (mongoose.connection.readyState === 2) {
    try {
      await mongoose.connection.asPromise();
      return;
    } catch {
      throw new DatabaseConnectionError();
    }
  }

  if (mongoose.connection.readyState === 3) {
    throw new DatabaseConnectionError();
  }

  const attempt = mongoose
    .connect(config.MONGO_URI, {
      serverSelectionTimeoutMS: config.MONGO_CONNECT_TIMEOUT_MS
    })
    .then(() => {
      if (mongoose.connection.readyState !== 1) {
        throw new DatabaseConnectionError();
      }
    })
    .catch(() => {
      logger.error('MongoDB initial connection failed');
      throw new DatabaseConnectionError();
    })
    .finally(() => {
      if (connectionAttempt === attempt) connectionAttempt = null;
    });

  connectionAttempt = attempt;
  return attempt;
}

export async function disconnectDatabase(): Promise<void> {
  if (disconnectionAttempt) return disconnectionAttempt;

  const attempt = (async () => {
    if (connectionAttempt) await connectionAttempt.catch(() => undefined);
    if (mongoose.connection.readyState === 0) return;

    try {
      await mongoose.disconnect();
      logger.info('MongoDB connection closed');
    } catch {
      logger.error('MongoDB disconnection failed');
      throw new Error('MongoDB disconnection failed');
    }
  })().finally(() => {
    if (disconnectionAttempt === attempt) disconnectionAttempt = null;
  });

  disconnectionAttempt = attempt;
  return attempt;
}

export function getDatabaseStatus(): DatabaseState {
  const readyState = mongoose.connection.readyState as DatabaseState['readyState'];
  const statuses: Record<DatabaseState['readyState'], DatabaseConnectionStatus> = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };

  return {
    status: statuses[readyState] ?? 'disconnected',
    isConnected: readyState === 1,
    readyState
  };
}
