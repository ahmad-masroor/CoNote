# CoNote web (React + Vite)

Drop-in replacement for `apps/web`.

1. Replace the contents of `apps/web` with this folder.
2. In the root `package.json` set: `"dev:web": "npm run dev --workspace=@conote/web"`
3. `npm install` at the repo root, then run `npm run dev:api` and `npm run dev:web`.
4. Open http://localhost:3000 (the port must match `CLIENT_ORIGIN` in `.env`, or CORS and the refresh-cookie origin check will fail).

Seeded logins (after `npm run seed`): owner@conote.dev, admin@conote.dev, member@conote.dev, guest@conote.dev, all with `ConoteDev!123`.

Written in TypeScript (`.tsx`), importing types only (`import type`) from `@conote/contracts`, so run `npm run build` at the repo root once to build the contracts package, then `npm run typecheck --workspace=@conote/web`. Strictness is relaxed in `tsconfig.json`; turn on `"strict": true` to tighten it.

Set `VITE_API_URL` if the API is not on http://localhost:5000.
