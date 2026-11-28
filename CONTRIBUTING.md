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

### Commit Guidelines
Use clear, imperative commit messages:
```
feat(auth): implement refresh token rotation endpoint
fix(realtime): prevent duplicate socket joins on reconnect
docs(contracts): update block schema properties
test(blocks): add optimistic locking conflict rejection test
```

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
npm run test

# 3. Verify clean git status (no untracked artifacts, .env, or node_modules)
git status
```

In your Pull Request description, include:
1. Summary of changes made.
2. Related issue or milestone.
3. Verification steps and test results.
4. Any architectural decisions or breaking changes.
