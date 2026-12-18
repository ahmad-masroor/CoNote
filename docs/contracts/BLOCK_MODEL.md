# Technical Contract: Block Model & Concurrency

## 1. Canonical Block Representation

In CoNote, documents are represented as an ordered collection of discrete, atomic **Blocks**. Each block has a globally unique, stable identifier that persists across content edits, position moves, and parent reassignments.

### 1.1 Block Schema

```typescript
interface Block {
  id: string;               // Stable UUID v4 identifier
  pageId: string;           // Target document page ID
  workspaceId: string;       // Target workspace ID (for tenant isolation)
  type: BlockType;          // Supported block type
  content: string;          // Primary text/markdown content
  properties: BlockProps;   // Type-specific attributes
  orderKey: string;         // Deterministic fractional ordering index
  version: number;          // Optimistic concurrency integer version (>= 1)
  createdBy: string;        // User ID of original author
  updatedBy: string;        // User ID of most recent editor
  createdAt: string;        // ISO-8601 timestamp
  updatedAt: string;        // ISO-8601 timestamp
}
```

---

## 2. Supported Initial Block Types

| Block Type | Content Semantics | Properties (`properties`) | Example Rendering / Behavior |
| :--- | :--- | :--- | :--- |
| `paragraph` | Freeform text / inline Markdown | `{}` | Standard prose paragraph |
| `heading_1` | Section heading text | `{ level: 1 }` | `<h1>` element |
| `heading_2` | Subsection heading text | `{ level: 2 }` | `<h2>` element |
| `heading_3` | Sub-subsection heading text | `{ level: 3 }` | `<h3>` element |
| `bullet_list` | List item text | `{}` | `<li>` element with bullet marker |
| `numbered_list`| List item text | `{}` | `<li>` element with numerical marker |
| `checklist` | To-do item text | `{ checked: boolean }` | Checkbox + strikethrough when checked |
| `code_block` | Raw source code | `{ language: string }` | `<pre><code>` block with syntax hints |
| `quote` | Quotation text | `{}` | `<blockquote>` element |
| `divider` | Empty string `""` | `{}` | `<hr>` horizontal separator rule |
| `callout` | Alert or note text | `{ calloutType: 'info' \| 'warning' \| 'tip' \| 'caution' }` | Highlighted container with icon |

---

## 3. Deterministic Ordering & Movement

CoNote uses **Fractional Indexing Strings** (`orderKey`) to maintain block ordering:

1. **Ordering Invariant**: When rendering a page, blocks are sorted lexicographically by `orderKey` in ascending order:
   ```typescript
   blocks.sort((a, b) => a.orderKey.localeCompare(b.orderKey));
   ```
2. **Inserting Between Blocks**:
   - To insert a block between Block A (`"a0"`) and Block B (`"a1"`), the client or server generates a midpoint key (e.g. `"a0M"`).
   - This eliminates the need to rewrite the indexes of subsequent blocks on every insert.
3. **Moving Blocks**:
   - Moving a block to a new position updates only that single block's `orderKey` to a key falling between its new neighbors.

---

## 4. Concurrency & Conflict Resolution Policy

### 4.1 Per-Block Optimistic Locking (Non-CRDT)

> [!IMPORTANT]
> **Architectural Notice**: CoNote's Tier 1 concurrency model is **Per-Block Last-Write-Wins with Optimistic Version Checks**. It is **NOT** a character-level Conflict-free Replicated Data Type (CRDT) or Operational Transformation (OT) engine. Edits to *different* blocks merge seamlessly without conflict, but simultaneous edits to the *same* block require optimistic reconciliation.

### 4.2 Mutation Flow & Conflict Detection

```mermaid
sequenceDiagram
    autonumber
    actor Alice
    participant Server
    actor Bob

    Alice->>Server: client:block_op (blockId="b1", expectedVersion=3, content="Alice edit")
    Note over Server: Server checks: b1.version === 3 (Match!)
    Server->>Server: b1.version = 4; b1.content = "Alice edit"; Save to DB
    Server-->>Alice: ack:success (version=4)
    Server-->>Bob: server:block_applied (blockId="b1", version=4, content="Alice edit")

    Bob->>Server: client:block_op (blockId="b1", expectedVersion=3, content="Bob edit")
    Note over Server: Server checks: b1.version === 3 (Conflict! current is 4)
    Server-->>Bob: server:block_rejected (reason="VERSION_CONFLICT", currentVersion=4, currentBlock)
    Note over Bob: Bob's client reconciles using current authoritative server state
```

### 4.3 Stale Write Detection & Reconciliation Rules
1. **Rejection**: If a client sends an update with `expectedVersion !== currentVersion`, the server **strictly rejects** the write and does not overwrite existing data.
2. **Reconciliation Options on the Client**:
   - **Automatic Refresh**: The client replaces its local block buffer with the authoritative `currentBlock` returned in the rejection payload.
   - **Conflict Notification**: If the local user had uncommitted keystrokes, the editor displays a non-blocking toast: *"This block was updated by a collaborator. Your latest change was preserved in your clipboard / scratchpad."*
   - **Non-Interference**: Edits to different blocks on the same page never conflict.

---

## 5. Operations Schema

All block operations adhere to the following contract:

```typescript
type BlockOperationType = 'insert' | 'update' | 'delete' | 'move';

interface BlockOperation {
  opId: string;              // Client-generated UUID for idempotency
  type: BlockOperationType;
  blockId: string;           // Target block ID
  pageId: string;            // Owning page ID
  workspaceId: string;       // Owning workspace ID
  expectedVersion: number;   // 0 for insert; current version (>= 1) for update/move/delete
  payload: {
    type?: BlockType;
    content?: string;
    properties?: Record<string, unknown>;
    orderKey?: string;
  };
  clientId?: string;         // Optional Socket client ID (defaults server-side to socket.id)
  timestamp: string;         // ISO-8601
}
```

## Rich editor extensions

The batch protocol continues to key each top-level block by UUID and expected version. Rich widgets use inline content for the caption or TeX source and structured properties for the rest. Property updates, duplication and move operations use ProseMirror transactions. Standalone MongoDB uses the basic editor, which treats advanced and marked blocks as read-only.

| Type | Properties |
| --- | --- |
| toggle | children, an ordered array of paragraph strings |
| table | grid, a rectangular string matrix, and header |
| columns | columns, two to four arrays of paragraph strings |
| image and file | assetId, fileName, alt, width in percent, optional imported image url |
| bookmark and embed | url, HTTP(S) only. Frames additionally require approved HTTPS player origins and paths |
| equation | TeX in content |
| page_link | pageRef, the target page ID |
| toc | Headings computed from the document |
| database_view | databaseId and optional viewId |

Blocks support indent from 0 to 8 and six-digit hex color. Inline UTF-16 ranges add strike, code, textColor, highlight, math, link, date, mention and pageRef. Mentions store workspace user IDs. Links retain IDs through renames. Markdown export adds a bounded base64url JSON comment around a readable fallback. Import validates properties and uses the existing sanitizer. Attachment IDs resolve within their workspace.
