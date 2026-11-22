# Pages Feature (`apps/web/src/features/pages`)

## Responsibilities
- Rendering hierarchical page navigation tree in the sidebar.
- Creating pages, nesting sub-pages, drag-and-drop or re-ordering page links.
- Updating page title and emoji icons.
- Navigating between active pages without full page reload.

## Structure
- `pages.view.js`: Renders the page tree DOM list.
- `pages.service.js`: Calls `/api/v1/pages` and fetches page tree.
