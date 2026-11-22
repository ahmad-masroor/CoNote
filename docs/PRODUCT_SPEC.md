# CoNote Product Specification

## 1. Executive Summary

**CoNote** is a modern, web-based, real-time collaborative workspace designed for knowledge management, technical documentation, and synchronous note-taking. It gives individuals and distributed teams a structured, block-based editor with live multi-user editing, granular conflict resolution, and integrated discussions.

---

## 2. Target Audience & Personas

- **Engineering & Product Teams**: Require code snippet support, nested architecture documentation, inline technical discussions, and synchronized pair-writing.
- **Student & Hackathon Groups**: Need rapid setup, zero friction, real-time brainstorm canvases, and easy export/import of AI-assisted conversations.
- **Knowledge Workers**: Value distraction-free writing, accessible navigation, and reliable revision histories.

---

## 3. Product Scope & Release Tiers

To ensure reliable delivery, product capabilities are divided into **Tier 1 (Mandatory v1.0 Core)** and **Tier 2 (Post-v1.0 Enhancements)**.

| Feature Area | Tier 1 (v1.0 MVP / Mandatory) | Tier 2 (v2.0 Enhancements) |
| :--- | :--- | :--- |
| **Workspaces & Pages** | Multi-workspace support, nested page tree, page title & icon, soft delete. | Workspace templates, page drag-and-drop hierarchy reordering, page pinning. |
| **Block Editor** | Core blocks (paragraph, heading 1-3, bulleted list, numbered list, checklist, code, quote, divider, callout), slash commands (`/`). | Image uploads, embedded tables, math/LaTeX blocks, collapsible toggles. |
| **Realtime Collaboration**| Multi-user live block editing, active collaborator avatar stack, remote cursor position broadcasting. | Multi-user selection ranges, collaborative voice notes, peer-to-peer audio. |
| **Conflict Handling** | Deterministic block-level optimistic versioning (reject stale writes, last-write-wins per block). | Character-level CRDT (Yjs/Automerge), automated semantic sentence-level merge. |
| **Discussions & Comments**| Block-level comments, replies, resolved/unresolved state. | Rich-text formatting inside comments, reaction emojis. |
| **Permissions & Sharing** | RBAC (Owner, Admin, Member, Guest), public/private share links with read/edit toggles. | Domain-restricted auto-join, password-protected share links, expiring links. |
| **History & Snapshots** | Automated periodic snapshots, manual version naming, single-click restoration. | Visual diff inspector highlighting exact line-by-line block additions and removals. |
| **Search & Discovery** | Workspace-wide full-text search across titles and block text. | Filter by author/date range, semantic/vector AI search. |
| **AI Chat & Imports** | ChatGPT, Claude, and Gemini export JSON import; standard Markdown (.md) import. | Direct LLM prompting inside the editor, automated note summarization. |
| **Notifications** | In-app notification center for mentions, comments, and workspace invites. | Email digest notifications, webhook integrations (Slack/Discord). |
| **Accessibility & UI** | WCAG 2.1 AA compliant keyboard navigation, semantic HTML, high contrast focus states, responsive mobile layout. | Customizable themes, custom font families. |

---

## 4. Detailed Feature Requirements

### 4.1 Workspaces & Hierarchical Pages
- **Workspaces**: Isolated containers of data. Users can belong to multiple workspaces with distinct roles.
- **Nested Pages**: Pages can have parent pages creating a multi-level tree (max depth recommended: 8 levels).
- **Page Metadata**: Each page has a title, optional emoji icon, optional cover banner, creator metadata, and timestamps.
- **Deletion Safety**: Deleting a parent page soft-deletes child pages, moving them to a Workspace Trash with a 30-day recovery window.

### 4.2 Canonical Block-Based Editor
- **Block Paradigm**: A document is an ordered sequence of discrete blocks. Each block has a unique UUID, type, text content, properties, and version.
- **Initial Supported Block Types**:
  1. `paragraph`: Standard body text.
  2. `heading_1`, `heading_2`, `heading_3`: Structured section headings.
  3. `bullet_list`: Unordered bullet items.
  4. `numbered_list`: Sequential numbered items.
  5. `checklist`: Interactive to-do items with boolean `checked` state.
  6. `code_block`: Monospace code snippet with optional language indicator.
  7. `quote`: Indented quotation block.
  8. `divider`: Horizontal rule separating sections.
  9. `callout`: Highlighted box with semantic alert types (`info`, `warning`, `tip`, `caution`).
- **Interaction & Keyboard Navigation**:
  - `Enter`: Creates a new default paragraph block immediately below the active block.
  - `Backspace` on empty block: Deletes current block and focuses previous block.
  - `Tab` / `Shift+Tab`: Indents / unindents list items.
  - `/` (Slash Command): Opens block selection popover.

### 4.3 Real-time Collaboration & Presence
- **Socket.IO Transport**: Real-time channel communicating over WebSockets with polling fallback.
- **Room Isolation**: Users join workspace rooms (`workspace:<id>`) for administrative events and page rooms (`page:<id>`) for active editing.
- **Presence Indicators**:
  - Top header displays avatar bubbles of currently active users on the open page.
  - Active block highlighting indicates which block another user is currently editing.
  - Cursor tracking displays remote user name and assigned pastel color near their active caret position.

### 4.4 Conflict Resolution Policy
- **Deterministic Optimistic Locking**:
  - Every block has an integer `version` field.
  - Clients send block mutations accompanied by `expectedVersion`.
  - The server verifies `block.version === expectedVersion`.
  - If equal: Server increments version to `version + 1`, commits change to database, and broadcasts `server:block_applied`.
  - If unequal: Server rejects the operation with `server:block_rejected` (`VERSION_CONFLICT`), returning the latest server block state for local client reconciliation.
  - Clear distinction: This deterministic block-level approach avoids silent data clobbering without introducing the heavy overhead of a full CRDT in Tier 1.

### 4.5 Comments & Mentions
- Users can highlight or select any block and create a discussion thread.
- Collaborators can reply to active threads.
- Resolved threads are archived from the main canvas but preserved in the document history.
- Typing `@name` triggers collaborator suggestions and issues an in-app notification.

### 4.6 Permissions & Access Control
- **Workspace Roles**:
  - `Owner`: Full administrative rights, billing, workspace deletion.
  - `Admin`: User management, workspace settings, page creation/deletion.
  - `Member`: Can read, create, and edit pages.
  - `Guest`: Restricted to explicitly shared pages only.
- **Share Links**:
  - Public view-only link.
  - Public comment-only link.
  - Public edit link (optional workspace setting).

### 4.7 Version History
- Every 10 minutes of active editing or upon manual user action, a `PageVersionSnapshot` is recorded.
- Users can view previous snapshots in a read-only comparison preview.
- Restoring a snapshot creates a new version state reflecting the restored block array.

### 4.8 Importing AI Chat Transcripts & Markdown
- Users can upload `.json` or `.md` files.
- Importer parses exported chats from ChatGPT, Claude, and Gemini:
  - User prompts are converted into Callout or Quote blocks.
  - Model responses are parsed into Paragraph and Code blocks.
- Importer sanitizes all input strings to prevent script injection and enforces a 5MB payload limit.

---

## 5. Non-Functional & Accessibility Requirements

- **Performance**: Initial page load under 1.5 seconds; local real-time event round-trip under 80ms over local networks.
- **Accessibility (WCAG 2.1 AA)**:
  - 100% keyboard navigable without mouse dependency.
  - Minimum color contrast ratio of 4.5:1 for body text and 3:1 for user interface components.
  - Screen reader accessible with ARIA live regions for collaboration status alerts.
- **Browser Compatibility**: Evergreen desktop and mobile browsers (Chrome, Firefox, Safari, Edge).
