# Frontend Architecture & Upgrade Backlog

## 1. Baseline Principles

CoNote begins with a **Vanilla JavaScript (ES Modules), HTML5, and CSS3** architecture.

> [!IMPORTANT]
> **Framework Discipline Rule**: Do not migrate to a heavy frontend framework (React, Vue, Svelte, Angular) merely because the application has multiple features or because a tutorial suggests it. Reconsider this decision only when documented evidence demonstrates persistent complexity, maintainability roadblocks, or rendering performance limitations.

---

## 2. Evaluation Criteria & Migration Triggers

The team will formally re-evaluate the vanilla frontend architecture at the end of **Sprint 3 (Real-time Editing)** based on the following concrete criteria:

| Evaluation Criterion | Acceptable (Stay Vanilla) | Trigger Threshold (Consider Framework) |
| :--- | :--- | :--- |
| **DOM Synchronization** | Observable store subscribers cleanly update changed blocks. | Frequent DOM desync bugs during rapid multi-user real-time typing. |
| **Code Modularity** | Views remain small (<200 LOC per feature module) and readable. | Boilerplate DOM creation (`document.createElement`) causes maintenance friction. |
| **Rendering Performance** | Document scroll and caret movement maintain 60 FPS up to 500 blocks. | Noticeable input lag or jank when re-rendering block lists. |
| **Accessibility (WCAG 2.1 AA)**| Focus management, keyboard navigation, and ARIA attributes work reliably. | Managing modal focus traps and ARIA live regions becomes overly error-prone. |

---

## 3. Potential Upgrade Candidates & Trade-offs

If a migration trigger is met, the following lightweight options should be prioritized over heavyweight frameworks:

1. **Preact (3KB) + HTM**:
   - *Pros*: Near-zero bundle size, standard JSX/tagged template literals, minimal learning curve, compatible with React ecosystem if needed.
   - *Cons*: Introduces a build or compile step (unless using htm in browser).
2. **Lit (Web Components)**:
   - *Pros*: Native browser Web Components, scoped CSS, declarative reactive properties, zero build requirement possible.
   - *Cons*: Different mental model for team members unfamiliar with custom elements.
3. **React 19**:
   - *Pros*: Vast ecosystem for rich-text editors and UI components.
   - *Cons*: Heavy bundle size, necessitates Vite/bundler build pipeline, higher abstraction.

---

## 4. Frontend Enhancement Backlog (Vanilla-Friendly)

These improvements can be implemented within the vanilla architecture:

- [ ] **Virtualized Block List**: Implement windowed rendering for documents with >500 blocks to only render visible blocks in the viewport.
- [ ] **Accessible Dialog Polyfill**: Standardize modal interactions using the native HTML `<dialog>` element with built-in `showModal()` and focus trapping.
- [ ] **Syntax Highlighting for Code Blocks**: Integrate a lightweight, bundleless syntax highlighter (e.g., Prism.js via CDN/ESM).
- [ ] **Keyboard Shortcut Manager**: Centralized dispatcher for shortcuts (`Ctrl/Cmd+K` for search, `Ctrl/Cmd+B` for bold, `/` for slash menu).
- [ ] **Offline Cache & Service Worker**: Cache static shell assets for instant load and offline resilience.
