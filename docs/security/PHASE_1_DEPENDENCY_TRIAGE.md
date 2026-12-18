# Phase 1 Dependency Audit Triage

**Date:** 2026-12-17
**Command run:** `npm audit` / `npm audit fix` (no `--force` was used).

## Before

`npm audit` reported **16 vulnerabilities** (6 moderate, 6 high, 4 critical) in the Phase 0 baseline tree.

## Fixed with non-breaking upgrades

`npm audit fix` updated 11 packages inside their existing semver ranges (lockfile only; no direct dependency range was raised):

| Package | Before | After | Runtime reachability |
| :--- | :--- | :--- | :--- |
| `body-parser` | 1.20.8 | 1.20.9 | API runtime (Express JSON/urlencoded parser) — fixed |
| `qs` | 6.16.0 | 6.16.3 | API runtime (query parsing via Express) — fixed |
| `engine.io` | 6.6.11 | 6.6.13 | API runtime (Socket.IO transport) — fixed |
| `engine.io-client` | 6.6.8 | 6.6.9 | Web client Socket.IO bundle — fixed |
| `socket.io-adapter` | 2.5.8 | 2.5.9 | API runtime (Socket.IO room fanout) — fixed |
| `ws` | 8.21.3 | 8.23.3 | API runtime (`/yjs` WebSocket + Socket.IO transport) — fixed |
| `mongodb` | 7.8.0 | 7.9.1 | API runtime (driver; OIDC advisory not exercised by our credential flow, fixed regardless) — fixed |
| `mongoose` | 9.12.3 | 9.13.6 | API runtime (ODM) — fixed |
| `bson` | 7.3.4 | 7.4.0 | API runtime (MongoDB driver serialization) — fixed |
| `@mongodb-js/saslprep` | 1.6.3 | 1.6.6 | API runtime (MongoDB driver auth helper) — fixed |
| `cross-spawn` | 7.0.6 | 7.1.2 | Build/install tooling (`argon2` -> `cross-env`), not API request path — fixed anyway |

Command result after fix: **7 vulnerabilities** (3 moderate, 1 high, 3 critical). Full gate (`npm run typecheck && npm test && npm run build`) passed after the update.

## Remaining — deferred to Phase 7

These were left as-is because the available fix is a **breaking major upgrade** and `npm audit fix --force` was not run.

| Advisory group | Severity | Affected | Why not reachable at production runtime | Phase 7 action |
| :--- | :--- | :--- | :--- | :--- |
| Vite (`vite`, transitive `esbuild`, `vite-node`) | critical / moderate | `vite <=6.4.5` direct dev dependency; `esbuild`, `vite-node` transitive | Development server and build tooling only. Production Vercel serves prebuilt static assets; Render runs compiled Node output. Not part of the API or browser runtime bundle. | Upgrade Vite 5 -> 8 (or current major), align `@vitejs/plugin-react`, re-verify build and dev server. |
| Vitest (`vitest`, transitive `@vitest/mocker`, `tinypool`) | critical / moderate | `vitest <=4.1.10` direct dev dependency; mocker/tinypool transitive | Test runner only; not included in any deployed artifact. | Upgrade Vitest 2 -> 5+, rewrite any affected test mocks, re-run unit + integration suites. |
| Zod (`zod <4.6.6`) | high | Direct runtime dependency in API and `@conote/contracts` | In principle reachable through request validation, but the advisory concerns memory exhaustion in oversized constrained collections. Mitigations in place: global 1 MB JSON body cap, 5 MB import cap, and explicit array caps in contracts (batches ≤ 1000, mentions ≤ 20, etc.). | Upgrade Zod 3 -> 4 (breaking validation semantics), update contracts, run all API/integration tests. This is the only remaining runtime-facing advisory and should be first in the Phase 7 dependency pass. |

## Notes

- `npm ci` in this agent sandbox reported three blocked lifecycle scripts (`argon2`, `esbuild`), but builds and tests passed; this is an environment install policy, not a repository defect.
- Post-fix `npm audit --json` counts 7 entries because some transitive packages share the same root advisory chains (Vite/Vitest groups).
