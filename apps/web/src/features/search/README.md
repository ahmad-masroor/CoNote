# Search Feature (`apps/web/src/features/search`)

## Responsibilities
- Quick search / command palette modal (invoked via `Cmd+K` / `Ctrl+K` or Search button).
- Live debounced search querying page titles and block contents.
- Highlighting matched query terms and keyboard navigation of search results.

## Structure
- `search-modal.view.js`: Renders keyboard-accessible search modal.
- `search.service.js`: Calls `/api/v1/workspaces/:id/search`.
