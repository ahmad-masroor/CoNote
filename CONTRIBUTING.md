# Contributing to CoNote

Thank you for contributing to CoNote! This is a collaborative group project. To ensure stability, code quality, and a smooth team workflow, please adhere to the following guidelines.

---

## 1. Git Workflow & Branching Strategy

We follow a structured Git feature branch workflow:

### Protected Branches
- `main`: The stable production/integration branch. **Direct pushes to `main` are strictly forbidden.** All changes must arrive via reviewed Pull Requests.

### Branch Naming Conventions
Always create feature branches off the latest `main` branch:
- `feature/<feature-name>` (e.g., `feature/auth-jwt-tokens`, `feature/block-editor-slash-menu`)
- `fix/<bug-description>` (e.g., `fix/socket-reconnect-leak`)
- `docs/<doc-topic>` (e.g., `docs/update-api-contract`)
- `chore/<task-name>` (e.g., `chore/ci-vitest-setup`)

### Commit Guidelines (Balanced Feature-Slice Commit Strategy)
All commits must follow a **Balanced Feature-Slice Commit Strategy** (vertical feature slices — one domain per commit):

1. **Format (Strict Single Type & Single Scope):**
   - Always use `<type>(<single-scope>): <imperative summary>` (e.g., `feat(pages): ...`, `fix(auth): ...`, `docs(workspaces): ...`).
   - Never use comma-separated types (`test,docs`) or multi-domain scopes (`users,auth`).
   - Allowed types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`.
   - Examples:
     ```
     chore(deps): add argon2 password hashing dependency
     feat(comments): add comment schemas and model
     feat(db): add transaction helper
     feat(comments): implement comment CRUD endpoints and tests
     docs(comments): document comment endpoints and roadmap progress
     ```

2. **Granularity (Vertical Feature Slices — One Domain Per Commit):**
   - **Dependencies:** Dedicated `chore(deps): ...` commit when installing or updating packages.
   - **Contracts & Models:** Group a single domain's Zod schemas and Mongoose model together (e.g., `feat(comments): add comment schemas and model`) instead of splitting every file.
   - **Infrastructure & Middleware:** One commit per distinct capability (e.g., `feat(db): add transaction helper`).
   - **Endpoints & Logic:** Keep a single domain's service, router, controller, and unit/integration tests together in one self-verifying commit (e.g., `feat(comments): implement comment CRUD endpoints and tests`).
   - **Documentation:** Group OpenAPI spec, stage docs, roadmap, and handoff updates for a completed slice into one `docs(<scope>): ...` commit.

3. **Guardrails & Verification:**
   - Run `npm run typecheck && npm test` (and `npm run build` at stage completion) before every commit so every commit compiles and passes independently.
   - Always stage explicit file paths (`git add <files>`) — never run `git add .` — keeping `.env` and unrelated edits (such as the intentional unstaged `README.md` diff) untouched.
   - Never modify `main` directly or push to any remote without explicit permission.

---

## 2. Safe Collaboration Rules

- **Never Force-Push**: Never run `git push --force` on shared remote branches.
- **Never Run Destructive Commands**: Avoid `git reset --hard` or `git clean -fd` unless thoroughly verified locally on an isolated throwaway branch.
- **Protect Secrets**: Never commit `.env` files, JWT secrets, passwords, or cloud credentials. Use `.env.example` as a template.
- **Review Before Merging**: At least one teammate code review is required prior to merging into `main`.

---

## 3. Engineering Standards

### Backend (Node.js + TypeScript + Express)
1. **Layered Separation**: Enforce strict separation of concerns:
   - `*.router.ts`: Route definitions and middleware binding.
   - `*.controller.ts`: HTTP request parsing and response mapping.
   - `*.service.ts`: Core business logic and database queries.
   - `*.schema.ts`: Input validation schemas using Zod.
   - `*.model.ts`: MongoDB models and data representations.
2. **Strict Typing**: No arbitrary `any` types. Leverage `@conote/contracts` for shared block, real-time, and API structures.
3. **Error Handling**: Use `AppError` and let `errorHandler` middleware format the response. All errors must follow the standard error payload:
   ```json
   {
     "success": false,
     "error": {
       "code": "ERROR_CODE",
       "message": "Human-readable description",
       "timestamp": "ISO-8601",
       "path": "/api/v1/..."
     }
   }
   ```

### Frontend (Vanilla JavaScript + HTML5 + CSS3)
1. **No External Frameworks**: Do not introduce React, Vue, Angular, or Tailwind. Adhere to the established vanilla architecture.
2. **State Decoupling**: Keep application state inside `apps/web/src/state/store.js`. Do not encode state directly in DOM attributes or global `window` objects.
3. **Accessibility (WCAG 2.1 AA)**:
   - Use semantic elements (`<header>`, `<nav>`, `<main>`, `<article>`, `<button>`).
   - All interactive elements must be keyboard-navigable (`Tab`, `Enter`, `Space`, `Escape`).
   - Use `:focus-visible` styling with visible contrast.
   - Supply `aria-label` or `aria-labelledby` for icon-only buttons.
4. **CSS Tokens**: Style using variables defined in `apps/web/src/styles/tokens.css`.

---

## 4. Pre-PR Checklist

Before pushing your branch and opening a Pull Request, execute and verify all of the following commands:

```bash
# 1. Typecheck the entire codebase
npm run typecheck

# 2. Run automated test suites
npm test

# 3. Build all workspaces
npm run build

# 4. Verify clean git status (no untracked artifacts, .env, or node_modules)
git status
```

In your Pull Request description, include:
1. Summary of changes made.
2. Related issue or milestone.
3. Verification steps and test results.
4. Any architectural decisions or breaking changes.
