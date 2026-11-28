# Imports Module (`apps/api/src/modules/imports`)

- `imports.model.ts`: `ImportRecordModel` (`import_records` audit collection).
- `parsers/sanitize.ts`: Prototype-pollution & nesting depth guards plus XSS sanitization (`<script>`, `javascript:`, `vbscript:`, `data:text/html`, inline `on*=` attributes).
- `parsers/markdown.parser.ts`: Markdown AST-lite parser producing CoNote blocks.
- `parsers/aiChat.parser.ts`: Auto-detecting parsers for ChatGPT, Claude, and Gemini JSON exports.
- `imports.service.ts`: Enforces `EDIT_CONTENT`, active workspace, non-deleted page, block limits, fractional ordering, `ImportRecordModel` persistence, and `server:block_applied` broadcasts.
- `imports.controller.ts` & `imports.router.ts`: Rate-limited `5 MB` (`MAX_IMPORT_FILE_SIZE_BYTES`) body-parsed endpoints `POST /api/v1/pages/:id/import-ai-chat` and `POST /api/v1/pages/:id/import-markdown`.
