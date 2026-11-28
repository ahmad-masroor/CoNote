import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { app } from './app.js';
import { config } from './config/index.js';
import { connectDatabase, disconnectDatabase } from './db/connection.js';
import { logger } from './lib/logger.js';
import { createServerLifecycle } from './server-lifecycle.js';

const httpServer = http.createServer(app);

export const io = new SocketIOServer(httpServer, {
  cors: {
    origin: config.CLIENT_ORIGIN,
    methods: ['GET', 'POST'],
    credentials: true
  },
  pingTimeout: 20000,
  pingInterval: 25000
});

io.on('connection', (socket) => {
  logger.info(`Socket connected: ${socket.id}`);
  socket.on('disconnect', (reason) => {
    logger.info(`Socket disconnected: ${socket.id} (reason: ${reason})`);
  });
});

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
  close: () =>
    new Promise<void>((resolveClose, rejectClose) =>
      io.close((error) => (error ? rejectClose(error) : resolveClose()))
    )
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
