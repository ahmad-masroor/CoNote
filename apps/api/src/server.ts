import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from './app.js';
import { config, describeIncompleteSignInConfig } from './config/index.js';
import { connectDatabase, disconnectDatabase } from './db/connection.js';
import { logger } from './lib/logger.js';
import { createRealtimeGateway } from './modules/realtime/socket.server.js';
import { attachYjsServer } from './modules/realtime/yjs-server.js';
import { createServerLifecycle } from './server-lifecycle.js';

for (const problem of describeIncompleteSignInConfig()) logger.warn(problem);

const httpServer = http.createServer(app);
const yjsGateway = attachYjsServer(httpServer);
const realtimeGateway = createRealtimeGateway(httpServer, {
  onAccessRevoked: (target, reason) => yjsGateway.revoke(target, reason)
});

export const io = realtimeGateway.io;

function listen(): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (error: Error) => {
      httpServer.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolveListen();
    };

    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    try {
      httpServer.listen(config.PORT);
    } catch (error) {
      httpServer.off('error', onError);
      httpServer.off('listening', onListening);
      rejectListen(error);
    }
  });
}

const lifecycle = createServerLifecycle({
  connectDatabase,
  disconnectDatabase,
  listen,
  close: async () => {
    await Promise.all([realtimeGateway.close(), yjsGateway.close()]);
  }
});

export const startServer = lifecycle.start;
export const shutdownServer = lifecycle.shutdown;
export { httpServer };

const isMainModule =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const handleSignal = (signal: string) => {
    void shutdownServer(signal).catch(() => {
      process.exitCode = 1;
    });
  };

  process.once('SIGTERM', () => handleSignal('SIGTERM'));
  process.once('SIGINT', () => handleSignal('SIGINT'));

  void startServer().catch(() => {
    process.exitCode = 1;
  });
}
