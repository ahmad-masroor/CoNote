# Users Module (`apps/api/src/modules/users`)

## Responsibilities
- User profile retrieval and updates (name, avatar, preferences).
- User search by email for workspace invites.
- Account settings and data privacy operations.

## Planned Structure
- `users.router.ts`: REST routes (`GET /api/v1/users/me`, `PATCH /api/v1/users/me`, `GET /api/v1/users/search`).
- `users.service.ts`: Querying user repository and filtering sensitive attributes (e.g., password hashes).
- `users.model.ts`: MongoDB schema/interface for `UserDocument`.
