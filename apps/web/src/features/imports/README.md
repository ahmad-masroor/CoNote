# Imports Feature (`apps/web/src/features/imports`)

## Responsibilities
- Modal dialog for uploading/importing Markdown documents and AI chat transcripts (ChatGPT / Claude / Gemini exports).
- Progress indicator during file upload and parse processing.
- Error banner when invalid file formats or excessive file sizes are submitted.

## Structure
- `import-modal.view.js`: Drag-and-drop file upload dialog.
- `import.service.js`: Multipart form upload or JSON payload POST to `/api/v1/pages/:id/import-*`.
