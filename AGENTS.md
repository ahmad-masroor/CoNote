# CoNote Agent Rules & Engineering Guardrails

These rules apply to all AI coding agents working in the CoNote repository (`D:\Hackathons\CoNote`). See [CONTRIBUTING.md](./CONTRIBUTING.md) for full engineering and PR standards.

---

## 1. Micro-Atomic Single-Domain Commit Strategy

1. **Single Type & Single Scope Only:**
   - Strictly use `<type>(<single-scope>): <imperative summary>`.
   - Never use comma-separated types (`test,docs`) or comma-separated scopes (`users,auth`).
   - Allowed types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`.

2. **Fine-Grained Vertical Slicing:**
   - **Dependencies:** Dedicated `chore(deps): ...` commit when adding or updating packages.
   - **Contracts:** Separate commit per domain entity's Zod schemas (`feat(contracts): add <entity> schemas`).
   - **Data & Infra:** Separate commits for each Mongoose model, DB helper, config change, or middleware (`feat(models): ...`, `feat(db): ...`, `feat(rbac): ...`).
   - **Features:** One domain/endpoint group per commit, always bundled with its corresponding unit/integration tests so every commit is self-verifying.
   - **Documentation:** Separate commits for API specs (`docs(openapi): ...`), technical/stage docs (`docs(<domain>): ...`), and project tracking (`docs(roadmap): ...`).

3. **Dependency Ordering & Verification:**
   - Order commits strictly by dependency: `deps` -> `contracts` -> `db`/`models`/`helpers` -> `config`/`middleware` -> `services`/`routes` + tests -> `docs`.
   - Every commit must compile and pass independently:
     ```bash
     npm run typecheck && npm test && npm run build
     ```

---

## 2. Git Safety & Workspace Guardrails

- **Explicit Staging Only:** Always run `git add <specific-files>` (or `git add -p <file>` for shared files). Never run `git add .` or `git add -A`.
- **Protect Secrets & Unrelated Edits:** Never stage `.env`, credentials, or unrelated modified/untracked files.
- **Branch Protection:** Never touch `main`, never force-push shared branches, and never push to any remote without explicit user permission.
- **Architecture Constraints:**
  - Backend (`apps/api`): Enforce `router -> controller -> service -> schema/model` separation, use `AppError`, and share contracts via `@conote/contracts`.
  - Frontend (`apps/web`): React 18 + TypeScript + Vite. Style with the existing CSS tokens and classes in `apps/web/src/styles.css` and `apps/web/src/richNote.css`; do not introduce a new UI framework (no MUI, Chakra, Tailwind, etc.) or a CDN font/asset dependency.
