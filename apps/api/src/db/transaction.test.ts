import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  startSession: vi.fn(),
  withTransaction: vi.fn(),
  endSession: vi.fn()
}));

vi.mock('mongoose', () => ({
  default: {
    startSession: mocks.startSession
  }
}));

import { withOptionalTransaction } from './transaction.js';

describe('Optional MongoDB transaction helper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.endSession.mockResolvedValue(undefined);
    mocks.startSession.mockResolvedValue({
      withTransaction: mocks.withTransaction,
      endSession: mocks.endSession
    });
  });

  it('commits work inside a MongoDB session transaction when supported', async () => {
    mocks.withTransaction.mockImplementation(async (fn: () => Promise<void>) => {
      await fn();
    });

    const result = await withOptionalTransaction(async (session) => {
      expect(session).not.toBeNull();
      return 'committed';
    });

    expect(result).toBe('committed');
    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.endSession).toHaveBeenCalledTimes(1);
  });

  it('falls back to non-transactional execution on standalone MongoDB servers', async () => {
    const standaloneError = Object.assign(
      new Error('Transaction numbers are only allowed on a replica set member or mongos'),
      { code: 20, codeName: 'IllegalOperation' }
    );
    mocks.withTransaction.mockRejectedValueOnce(standaloneError);

    const sessionsSeen: unknown[] = [];
    const result = await withOptionalTransaction(async (session) => {
      sessionsSeen.push(session);
      return 'fallback-ok';
    });

    expect(result).toBe('fallback-ok');
    expect(sessionsSeen).toEqual([null]);
    expect(mocks.endSession).toHaveBeenCalledTimes(1);
  });

  it('propagates domain errors without retrying outside the transaction', async () => {
    mocks.withTransaction.mockImplementationOnce(async (fn: () => Promise<void>) => {
      await fn();
    });

    await expect(
      withOptionalTransaction(async () => {
        throw new Error('Refresh token reused');
      })
    ).rejects.toThrow('Refresh token reused');

    expect(mocks.endSession).toHaveBeenCalledTimes(1);
  });
});
