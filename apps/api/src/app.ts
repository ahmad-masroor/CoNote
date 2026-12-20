import express, { type Application } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { config, parseAllowedOrigins } from './config/index.js';
import { authRouter } from './modules/auth/auth.router.js';
import { blocksRouter, pageBlocksRouter } from './modules/blocks/blocks.router.js';
import {
  blockCommentsRouter,
  commentsRouter,
  pageCommentsRouter,
  workspaceCommentsRouter
} from './modules/comments/comments.router.js';
import { databasesRouter, workspaceDatabasesRouter } from './modules/databases/databases.router.js';
import { healthRouter, readinessHandler } from './modules/health/health.router.js';
import { pageExportsRouter } from './modules/exports/exports.router.js';
import { pageImportsRouter } from './modules/imports/imports.router.js';
import { integrationsRouter } from './modules/integrations/integrations.router.js';
import { notificationsRouter } from './modules/notifications/notifications.router.js';
import { pagesRouter, workspacePagesRouter } from './modules/pages/pages.router.js';
import { workspaceSearchRouter } from './modules/search/search.router.js';
import { pageShareLinksRouter, shareLinksRouter } from './modules/sharing/sharing.router.js';
import { usersRouter } from './modules/users/users.router.js';
import { pageTrashRouter, workspaceTrashRouter } from './modules/trash/trash.router.js';
import { pageVersionsRouter, versionsRouter } from './modules/versions/versions.router.js';
import { invitesRouter, workspaceExtrasRouter } from './modules/workspaces/workspaceExtras.router.js';
import { workspacesRouter } from './modules/workspaces/workspaces.router.js';
import { pageYjsRouter } from './modules/realtime/yjs.router.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFoundHandler } from './middleware/notFound.js';

const IMPORT_ROUTE_PATTERN = /^\/api\/v1\/pages\/[^/]+\/import-(?:ai-chat(?:\/preview)?|markdown)\/?$/;

export function createApp(): Application {
  const app = express();

  // Reverse proxy trust (off by default to prevent X-Forwarded-For spoofing).
  app.set('trust proxy', config.TRUST_PROXY);

  // Security headers per docs/security/SECURITY.md (CSP, X-Frame-Options: DENY, nosniff)
  app.use(
    helmet({
      frameguard: { action: 'deny' }
    })
  );

  // CORS configuration (single source of truth from config.CLIENT_ORIGIN, exact origin, credentials enabled)
  const allowedOrigins = parseAllowedOrigins(config.CLIENT_ORIGIN);
  app.use(
    cors({
      origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization']
    })
  );

  // Body and cookie parsers: 1mb global cap; import routes mount their own 5MB parser.
  const globalJsonParser = express.json({ limit: '1mb' });
  const globalUrlencodedParser = express.urlencoded({ extended: true, limit: '1mb' });
  app.use((req, res, next) => {
    if (IMPORT_ROUTE_PATTERN.test(req.path)) {
      next();
      return;
    }
    globalJsonParser(req, res, next);
  });
  app.use((req, res, next) => {
    if (IMPORT_ROUTE_PATTERN.test(req.path)) {
      next();
      return;
    }
    globalUrlencodedParser(req, res, next);
  });
  app.use(cookieParser());

  // HTTP request logging (only non-test environments)
  if (config.NODE_ENV !== 'test') {
    app.use(morgan(config.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  // Root health check endpoint
  app.use('/health', healthRouter);
  app.get('/ready', readinessHandler);

  // API v1 prefix
  const apiV1Router = express.Router();
  apiV1Router.use('/health', healthRouter);
  apiV1Router.get('/ready', readinessHandler);
  apiV1Router.use('/auth', authRouter);
  apiV1Router.use('/users', usersRouter);
  // Mount per-route-auth workspace subrouters before workspacesRouter so requireAuth runs once per request.
  apiV1Router.use('/workspaces', workspacePagesRouter);
  apiV1Router.use('/workspaces', workspaceDatabasesRouter);
  apiV1Router.use('/workspaces', workspaceSearchRouter);
  apiV1Router.use('/workspaces', workspaceCommentsRouter);
  apiV1Router.use('/workspaces', workspaceTrashRouter);
  apiV1Router.use('/workspaces', workspaceExtrasRouter);
  apiV1Router.use('/workspaces', workspacesRouter);
  apiV1Router.use('/invites', invitesRouter);
  // Mount per-route-auth page subrouters before pagesRouter so requireAuth runs once per /pages* request.
  apiV1Router.use('/pages', pageTrashRouter);
  apiV1Router.use('/pages', pageYjsRouter);
  apiV1Router.use('/pages', pageBlocksRouter);
  apiV1Router.use('/pages', pageCommentsRouter);
  apiV1Router.use('/pages', pageShareLinksRouter);
  apiV1Router.use('/pages', pageVersionsRouter);
  apiV1Router.use('/pages', pageImportsRouter);
  apiV1Router.use('/pages', pageExportsRouter);
  apiV1Router.use('/pages', pagesRouter);
  // Mount per-route-auth block subrouters before blocksRouter so requireAuth runs once per /blocks* request.
  apiV1Router.use('/blocks', blockCommentsRouter);
  apiV1Router.use('/blocks', blocksRouter);
  apiV1Router.use('/comments', commentsRouter);
  apiV1Router.use('/share-links', shareLinksRouter);
  apiV1Router.use('/versions', versionsRouter);
  apiV1Router.use('/notifications', notificationsRouter);
  apiV1Router.use('/databases', databasesRouter);
  apiV1Router.use('/integrations', integrationsRouter);

  // Mount API v1 router
  app.use('/api/v1', apiV1Router);

  // 404 Route Handler
  app.use(notFoundHandler);

  // Centralized Error Handling Middleware
  app.use(errorHandler);

  return app;
}

export const app = createApp();
