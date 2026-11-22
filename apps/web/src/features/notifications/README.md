# Notifications Feature (`apps/web/src/features/notifications`)

## Responsibilities
- Bell icon with unread badge counter in top header.
- Dropdown popover listing notifications (mentions, comments, permissions).
- Mark as read / mark all as read buttons.

## Structure
- `notifications-bell.view.js`: Renders bell icon and badge.
- `notifications-list.view.js`: Renders list of notification cards.
- `notifications.service.js`: Calls `/api/v1/notifications`.
