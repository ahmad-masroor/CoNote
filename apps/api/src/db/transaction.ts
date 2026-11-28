import mongoose, { type ClientSession } from 'mongoose';
import { logger } from '../lib/logger.js';

function isStandaloneTransactionUnsupported(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const err = error as { code?: unknown; codeName?: unknown; message?: unknown };
  if (err.code === 20 || err.codeName === 'IllegalOperation') {
    return true;
  }

  if (typeof err.message !== 'string') {
    return false;
  }

  return (
    err.message.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    err.message.includes('This MongoDB deployment does not support retryable writes')
  );
}

function isStandaloneTopology(): boolean {
  const client = (
    mongoose as unknown as {
      connection?: {
        getClient?: () => { topology?: { description?: { type?: string } } };
      };
    }
  ).connection?.getClient?.();
  return client?.topology?.description?.type === 'Single';
}

/**
 * Executes work inside a MongoDB multi-document ACID transaction when connected
 * to a replica set or mongos, and falls back to non-transactional execution on
 * standalone local MongoDB instances where multi-doc transactions are unsupported.
 */
export async function withOptionalTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>
): Promise<T> {
  if (typeof mongoose.startSession !== 'function' || isStandaloneTopology()) {
    return work(null);
  }

  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    if (isStandaloneTransactionUnsupported(error)) {
      logger.debug('Standalone MongoDB detected; executing operation without replica-set transaction');
      return work(null);
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
