import { describe, expect, it, vi } from 'vitest';
import { createServerLifecycle } from './server-lifecycle.js';

function makeDependencies() {
  return {
    connectDatabase: vi.fn(async (): Promise<void> => undefined),
    disconnectDatabase: vi.fn(async (): Promise<void> => undefined),
    listen: vi.fn(async (): Promise<void> => undefined),
    close: vi.fn(async (): Promise<void> => undefined)
  };
}

describe('API server lifecycle', () => {
  it('does not listen and cleans up when the database connection fails', async () => {
    const dependencies = makeDependencies();
    dependencies.connectDatabase.mockRejectedValueOnce(new Error('private driver detail'));
    const lifecycle = createServerLifecycle(dependencies);

    await expect(lifecycle.start()).rejects.toThrow('API startup failed');

    expect(dependencies.listen).not.toHaveBeenCalled();
    expect(dependencies.disconnectDatabase).toHaveBeenCalledTimes(1);
  });

  it('starts only after connecting and closes Socket.IO/HTTP before disconnecting MongoDB', async () => {
    const dependencies = makeDependencies();
    const calls: string[] = [];
    dependencies.connectDatabase.mockImplementation(async () => {
      calls.push('connect');
    });
    dependencies.listen.mockImplementation(async () => {
      calls.push('listen');
    });
    dependencies.close.mockImplementation(async () => {
      calls.push('close');
    });
    dependencies.disconnectDatabase.mockImplementation(async () => {
      calls.push('disconnect');
    });
    const lifecycle = createServerLifecycle(dependencies);

    await lifecycle.start();
    expect(dependencies.connectDatabase).toHaveBeenCalledTimes(1);
    expect(dependencies.listen).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['connect', 'listen']);

    await lifecycle.shutdown('SIGTERM');

    expect(dependencies.close).toHaveBeenCalledTimes(1);
    expect(dependencies.disconnectDatabase).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['connect', 'listen', 'close', 'disconnect']);
  });

  it('does not listen twice when startup is requested again', async () => {
    const dependencies = makeDependencies();
    const lifecycle = createServerLifecycle(dependencies);

    await lifecycle.start();
    await lifecycle.start();

    expect(dependencies.connectDatabase).toHaveBeenCalledTimes(1);
    expect(dependencies.listen).toHaveBeenCalledTimes(1);
  });

  it('makes shutdown idempotent', async () => {
    const dependencies = makeDependencies();
    const lifecycle = createServerLifecycle(dependencies);
    await lifecycle.start();

    const firstShutdown = lifecycle.shutdown('SIGINT');
    const secondShutdown = lifecycle.shutdown('SIGTERM');
    await Promise.all([firstShutdown, secondShutdown]);

    expect(firstShutdown).toBe(secondShutdown);
    expect(dependencies.close).toHaveBeenCalledTimes(1);
    expect(dependencies.disconnectDatabase).toHaveBeenCalledTimes(1);
  });

  it('does not start listening if shutdown arrives during database startup', async () => {
    const dependencies = makeDependencies();
    let finishConnect!: () => void;
    dependencies.connectDatabase.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishConnect = resolve;
        })
    );
    const lifecycle = createServerLifecycle(dependencies);

    const startAttempt = lifecycle.start();
    const shutdownAttempt = lifecycle.shutdown('SIGTERM');
    finishConnect();
    await Promise.all([startAttempt, shutdownAttempt]);

    expect(dependencies.listen).not.toHaveBeenCalled();
    expect(dependencies.disconnectDatabase).toHaveBeenCalledTimes(1);
  });
});
