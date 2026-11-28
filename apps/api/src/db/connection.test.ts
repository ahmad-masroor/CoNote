import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: {
    readyState: 0,
    asPromise: vi.fn(),
    on: vi.fn()
  },
  connect: vi.fn(),
  disconnect: vi.fn()
}));

vi.mock('mongoose', () => ({
  default: {
    connection: mocks.connection,
    connect: mocks.connect,
    disconnect: mocks.disconnect
  }
}));

import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseStatus
} from './connection.js';
import { config } from '../config/index.js';

describe('MongoDB connection manager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.readyState = 0;
    mocks.connection.asPromise.mockResolvedValue(undefined);
    mocks.connect.mockImplementation(async () => {
      mocks.connection.readyState = 1;
      return {};
    });
    mocks.disconnect.mockImplementation(async () => {
      mocks.connection.readyState = 0;
    });
  });

  it('connects through the validated configuration and waits for Mongoose', async () => {
    await connectDatabase();

    expect(mocks.connect).toHaveBeenCalledWith(config.MONGO_URI, {
      serverSelectionTimeoutMS: config.MONGO_CONNECT_TIMEOUT_MS
    });
    expect(getDatabaseStatus()).toMatchObject({ status: 'connected', isConnected: true, readyState: 1 });
  });

  it('shares an in-flight connection attempt rather than opening duplicates', async () => {
    let finishConnection!: () => void;
    mocks.connect.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishConnection = () => {
            mocks.connection.readyState = 1;
            resolve();
          };
        })
    );

    const first = connectDatabase();
    const second = connectDatabase();

    expect(mocks.connect).toHaveBeenCalledTimes(1);
    finishConnection();
    await Promise.all([first, second]);
  });

  it('reports connection failures without exposing the original URI or driver error', async () => {
    mocks.connect.mockRejectedValueOnce(
      new Error('failed mongodb://local-user:local-password@127.0.0.1/private')
    );

    await expect(connectDatabase()).rejects.toThrow('MongoDB connection failed');
    expect(getDatabaseStatus().isConnected).toBe(false);
  });

  it('reports unexpected disconnections from Mongoose readyState', async () => {
    mocks.connection.readyState = 2;
    expect(getDatabaseStatus().status).toBe('connecting');

    mocks.connection.readyState = 1;
    expect(getDatabaseStatus().status).toBe('connected');

    mocks.connection.readyState = 3;
    expect(getDatabaseStatus().status).toBe('disconnecting');

    mocks.connection.readyState = 0;
    expect(getDatabaseStatus()).toMatchObject({ status: 'disconnected', isConnected: false });
  });

  it('closes an active connection and safely ignores an already closed connection', async () => {
    mocks.connection.readyState = 1;

    await disconnectDatabase();
    await disconnectDatabase();

    expect(mocks.disconnect).toHaveBeenCalledTimes(1);
    expect(getDatabaseStatus().isConnected).toBe(false);
  });
});
