# Imports Module (`apps/api/src/modules/imports`)

## Responsibilities
- Parsing, sanitizing, and importing AI chat transcripts (ChatGPT, Claude, Gemini export formats) and Markdown files into CoNote page documents.
- Conversion of conversation turns into structured CoNote blocks (e.g., prompt as callout/quote, response as paragraphs/code blocks).
- Strict payload sanitization against malicious payloads, recursive tags, and prompt injection vectors.
- Enforcing file size limits (e.g., max 5MB) and rate limits on import endpoints.

## Planned Structure
- `imports.router.ts`: REST routes (`POST /pages/:id/import-ai-chat`, `POST /pages/:id/import-markdown`).
- `imports.service.ts`: Format parsers (ChatGPT JSON, Claude JSON, Markdown AST), block converter, and sanitization.
- `parsers/chatgpt.parser.ts`: Parser for OpenAI export format.
- `parsers/markdown.parser.ts`: Parser for standard Markdown.
