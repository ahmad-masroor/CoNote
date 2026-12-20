# Users Module (`apps/api/src/modules/users`)

## Responsibilities
- User profile retrieval and updates (name, avatar, preferences).
- Account settings and data privacy operations.

## Planned Structure
- `users.router.ts`: REST routes (`GET /api/v1/users/me`, `PATCH /api/v1/users/me`).
- `users.service.ts`: Querying user repository and filtering sensitive attributes (e.g., password hashes).
- `users.model.ts`: MongoDB schema/interface for `UserDocument`.
