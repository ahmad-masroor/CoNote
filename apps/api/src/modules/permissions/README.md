# Permissions Module (`apps/api/src/modules/permissions`)

## Responsibilities
- Role-Based Access Control (RBAC) engine for workspace-level roles (`owner`, `admin`, `member`, `guest`).
- Page-level permission overrides (`read`, `comment`, `edit`, `admin`).
- Real-time permission revocation enforcement (kicking revoked sockets from rooms).

## Planned Structure
- `permissions.service.ts`: Permission evaluation engine checking effective rights.
- `permissions.middleware.ts`: Route guards (`requireWorkspaceRole`, `requirePageAccess`).
- `permissions.constants.ts`: Role definitions, permission matrices, and hierarchy.
