# Auth Feature (`apps/web/src/features/auth`)

## Responsibilities
- User authentication forms (Sign In, Sign Up, Forgot Password).
- Managing session tokens in localStorage or memory.
- Redirecting unauthenticated visitors to login.
- Rendering current user profile widget in the sidebar.

## Structure
- `auth.view.js`: Renders login/register modal and profile badge.
- `auth.service.js`: Calls `/api/v1/auth` endpoints and dispatches state updates to `appStore`.
