import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { app } from './app.js';
import { config } from './config/index.js';
import { logger } from './lib/logger.js';
import { connectDatabase, disconnectDatabase } from './db/connection.js';

const httpServer = http.createServer(app);

// Initialize Socket.IO instance
export const io = new SocketIOServer(httpServer, {
  cors: {
    origin: config.CLIENT_ORIGIN,
    methods: ['GET', 'POST'],
    credentials: true
  },
  pingTimeout: 20000,
  pingInterval: 25000
});

// Realtime connection lifecycle hook
io.on('connection', (socket) => {
  logger.info(`Socket connected: ${socket.id}`);

  socket.on('disconnect', (reason) => {
    logger.info(`Socket disconnected: ${socket.id} (reason: ${reason})`);
  });
});

async function startServer(): Promise<void> {
  try {
    await connectDatabase();

    httpServer.listen(config.PORT, () => {
      logger.info(`🚀 CoNote API service listening on http://localhost:${config.PORT}`);
      logger.info(`   Environment: ${config.NODE_ENV}`);
      logger.info(`   Client Origin: ${config.CLIENT_ORIGIN}`);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown handling
const shutdown = async (signal: string) => {
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  io.close(() => {
    logger.info('Socket.IO server closed');
  });

  httpServer.close(async () => {
    logger.info('HTTP server closed');
    await disconnectDatabase();
    process.exit(0);
  });

  // Force shutdown after timeout
  setTimeout(() => {
    logger.error('Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Start server if executed directly
if (process.env.NODE_ENV !== 'test') {
  startServer();
}

export { httpServer };
