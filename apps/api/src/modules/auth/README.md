# Auth Module (`apps/api/src/modules/auth`)

## Responsibilities
- User registration, login, logout, and token rotation.
- Password hashing (Argon2id or Bcrypt) and credential verification.
- Issuance and verification of JWT access tokens and secure HTTP-only refresh tokens.
- Google sign-in (`google.service.ts`) and emailed registration/reset codes (`emailCode.service.ts`), each off until configured.
- Authentication middleware for protecting REST routes and Socket.IO handshakes.

## Planned Structure
- `auth.router.ts`: REST routes (`/register`, `/login`, `/logout`, `/refresh`, `/me`).
- `auth.controller.ts`: Request parsing, invoking service, formatting responses.
- `auth.service.ts`: Business logic for credential validation and token signing.
- `auth.schema.ts`: Zod validation schemas for login and registration payloads.
- `auth.middleware.ts`: Bearer token extraction and validation middleware (`requireAuth`).
