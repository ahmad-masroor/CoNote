# Notifications Module (`apps/api/src/modules/notifications`)

## Responsibilities
- User notifications for document mentions, comments, workspace invitations, and permission changes.
- Marking notifications as read/unread and dismissing them.
- Real-time notification dispatch via user-specific socket rooms (`user:<userId>`).

## Planned Structure
- `notifications.router.ts`: REST routes (`GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`).
- `notifications.service.ts`: Notification creation, delivery dispatch, and querying.
- `notifications.model.ts`: MongoDB schema/interface for `NotificationDocument`.
