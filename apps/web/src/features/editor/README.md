# Editor Feature (`apps/web/src/features/editor`)

## Responsibilities
- Rendering block elements (`paragraph`, `heading`, `bullet_list`, `numbered_list`, `checklist`, `code_block`, `quote`, `callout`, `divider`).
- Handling keyboard navigation (Enter creates block, Backspace on empty deletes, Tab/Shift-Tab indents, Arrow keys navigate).
- Slash command menu (`/` triggers block type menu).
- Dispatching local block operations to `appStore` and `realtime` client.
- Applying remote block updates deterministically.

## Structure
- `editor.view.js`: Renders block list and attaches keyboard listeners.
- `block.renderer.js`: Factory rendering individual block DOM nodes.
- `slash-menu.js`: Popup slash command chooser.
