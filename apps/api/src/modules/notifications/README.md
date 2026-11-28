# Notifications Module (`apps/api/src/modules/notifications`)

- `notifications.model.ts`: `NotificationModel` (`notifications` collection: `userId`, `type: 'mention' | 'comment' | 'invite' | 'permission_change'`, `actorId`, `pageId`, `workspaceId`, `message`, `isRead`).
- `notifications.schema.ts`: Zod validation schemas for notification listing and read markers.
- `notifications.service.ts`: Notification creation + live dispatch to `user:<userId>` via `RealtimeBroadcaster.emitToUser`, plus read/read-all updates.
- `notifications.controller.ts` & `notifications.router.ts`: `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`.
