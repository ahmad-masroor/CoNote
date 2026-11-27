import { logger } from './lib/logger.js';

export interface ServerLifecycleDependencies {
  connectDatabase: () => Promise<void>;
  disconnectDatabase: () => Promise<void>;
  listen: () => Promise<void>;
  close: () => Promise<void>;
}

export function createServerLifecycle(dependencies: ServerLifecycleDependencies) {
  let startAttempt: Promise<void> | null = null;
  let shutdownAttempt: Promise<void> | null = null;
  let isListening = false;
  let isStopping = false;

  function start(): Promise<void> {
    if (isListening) return Promise.resolve();
    if (startAttempt) return startAttempt;
    if (shutdownAttempt || isStopping) {
      return Promise.reject(new Error('Server shutdown has started'));
    }

    const attempt = (async () => {
      try {
        await dependencies.connectDatabase();
        if (isStopping) return;

        await dependencies.listen();
        if (isStopping) {
          await dependencies.close();
          return;
        }

        isListening = true;
        logger.info('CoNote API server is accepting requests');
      } catch {
        logger.error('API startup failed; database or HTTP server is unavailable');
        try {
          await dependencies.disconnectDatabase();
        } catch {
          logger.error('Database cleanup after startup failure failed');
        }
        throw new Error('API startup failed');
      }
    })().finally(() => {
      if (startAttempt === attempt) startAttempt = null;
    });

    startAttempt = attempt;
    return attempt;
  }

  function shutdown(signal: string): Promise<void> {
    if (shutdownAttempt) return shutdownAttempt;
    isStopping = true;

    const attempt = (async () => {
      logger.info(`Received ${signal}; shutting down CoNote API`);
      if (startAttempt) await startAttempt.catch(() => undefined);

      try {
        if (isListening) await dependencies.close();
      } finally {
        isListening = false;
        await dependencies.disconnectDatabase();
      }

      logger.info('CoNote API shutdown complete');
    })();

    shutdownAttempt = attempt;
    return attempt;
  }

  return { start, shutdown };
}
