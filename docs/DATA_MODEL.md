# CoNote Data Model & Schema Specification

## 1. Overview & Entity Relationship Diagram

CoNote persists data in MongoDB. Collections are structured to optimize hierarchical page queries, fast block lookups, and multi-tenant workspace isolation.

```mermaid
erDiagram
    USERS ||--o{ WORKSPACE_MEMBERSHIPS : holds
    WORKSPACES ||--o{ WORKSPACE_MEMBERSHIPS : contains
    WORKSPACES ||--o{ PAGES : owns
    PAGES ||--o{ PAGES : "parent of (nested)"
    PAGES ||--o{ BLOCKS : contains
    BLOCKS ||--o{ COMMENTS : has
    PAGES ||--o{ VERSION_SNAPSHOTS : snapshots
    PAGES ||--o{ SHARES : grants
    USERS ||--o{ NOTIFICATIONS : receives
    PAGES ||--o{ IMPORT_RECORDS : imports
```

---

## 2. Collections & Field Specifications

### 2.1 `users`
Represents registered user accounts.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | MongoDB identifier |
| `email` | String | Unique, Required, Lowercase | User email address |
| `passwordHash` | String | Required | Argon2id / Bcrypt hash |
| `fullName` | String | Required, Trimmed | Display name |
| `avatarUrl` | String | Optional | URL to avatar image |
| `color` | String | Required | Assigned presence hex color code |
| `createdAt` | Date | Required | Creation timestamp |
| `updatedAt` | Date | Required | Update timestamp |

**Indexes:**
- `{ email: 1 }` (Unique)

---

### 2.2 `workspaces`
Top-level multi-tenant container for all pages and collaboration.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `name` | String | Required, Max 100 chars | Workspace name |
| `slug` | String | Unique, Lowercase | URL slug |
| `ownerId` | ObjectId | Ref: users | Creator and billing owner |
| `isArchived` | Boolean | Default: false | Soft-archive flag |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ slug: 1 }` (Unique)
- `{ ownerId: 1 }`

---

### 2.3 `workspace_memberships`
Join table defining user roles within a workspace.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `workspaceId` | ObjectId | Ref: workspaces, Required | Associated workspace |
| `userId` | ObjectId | Ref: users, Required | Member user |
| `role` | String | Enum: `owner`, `admin`, `member`, `guest` | Role level |
| `createdAt` | Date | Required | Timestamp |

**Indexes:**
- `{ workspaceId: 1, userId: 1 }` (Unique compound index)

---

### 2.4 `pages`
Document node in the workspace navigation tree.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `workspaceId` | ObjectId | Ref: workspaces, Required | Workspace container |
| `parentPageId` | ObjectId | Ref: pages, Nullable | Parent page ID (null = root level) |
| `title` | String | Required, Default: 'Untitled' | Document title |
| `icon` | String | Optional | Emoji or icon identifier |
| `coverUrl` | String | Optional | Header banner image |
| `orderIndex` | Number | Default: 0 | Ordering index within parent tree |
| `isDeleted` | Boolean | Default: false | Soft delete status |
| `deletedAt` | Date | Nullable | Deletion timestamp |
| `createdBy` | ObjectId | Ref: users, Required | Author |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ workspaceId: 1, parentPageId: 1, orderIndex: 1 }`
- `{ workspaceId: 1, isDeleted: 1 }`

**Soft delete / trash lifecycle:** Deleting a page soft-deletes the page and all descendants with a shared `deletedAt` timestamp. Restore (`POST /pages/:id/restore`) restores the deleted batch. Trash listing lazily hard-purges pages whose `deletedAt` is older than **30 days** in bounded, idempotent batches (50 pages per batch, up to 4 batches per call); permanent delete / empty trash delete the page subtree and cascade blocks, comments, share links, version snapshots, notifications, import records, chat import records, and block batch receipts. Trash roots are deleted pages whose parent is missing or not deleted; descendant counts are computed from deleted pages sharing the same workspace.

---

### 2.5 `blocks`
Atomic unit of content inside a document.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | UUID / String | Primary Key | Stable UUID block identifier |
| `pageId` | ObjectId | Ref: pages, Required | Owning page |
| `workspaceId` | ObjectId | Ref: workspaces, Required | Denormalized for security isolation |
| `type` | String | Enum: `paragraph`, `heading_1`, `heading_2`, `heading_3`, `bullet_list`, `numbered_list`, `checklist`, `code_block`, `quote`, `divider`, `callout` | Block type |
| `content` | String | Default: '' | Plain text or Markdown content |
| `properties` | Object | Default: `{}` | Type-specific attributes (`checked`, `language`, `calloutType`) |
| `orderKey` | String | Required | Deterministic fractional ordering string |
| `version` | Number | Integer, Non-negative, Default: 1 | Optimistic concurrency version |
| `createdBy` | ObjectId | Ref: users, Required | Block creator |
| `updatedBy` | ObjectId | Ref: users, Required | Last editor |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ pageId: 1, orderKey: 1 }` (Fast sorted retrieval of page blocks)
- `{ pageId: 1, _id: 1 }` (Fast single block mutation lookup)

---

### 2.6 `comments`
Block-level discussion threads and one-level replies. Root comments have `parentId: null`; replies store the thread root ID in `parentId` (a reply to a reply is attached to the thread root). `mentions` is an explicit list of workspace member user IDs validated server-side; text is not parsed for `@` tokens.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `blockId` | String (UUID) | Required | Target block |
| `pageId` | ObjectId | Ref: pages, Required | Owning page |
| `workspaceId` | ObjectId | Ref: workspaces, Required | Tenant isolation scope |
| `authorId` | ObjectId | Ref: users, Required | Comment/reply author |
| `content` | String | Required, Max 2000 chars | Comment body text |
| `parentId` | String | Nullable, Default: null | Thread root comment ID for replies; `null` for roots |
| `mentions` | String[] | Default: `[]`, Max 20 validated IDs | Mentioned workspace member user IDs |
| `isResolved` | Boolean | Default: false | Thread resolution status (evaluated on root comments) |
| `resolvedBy` | ObjectId | Ref: users, Nullable | Resolving user |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ blockId: 1, createdAt: 1 }`
- `{ pageId: 1, isResolved: 1 }`
- `{ pageId: 1, parentId: 1, isResolved: 1 }`
- `{ workspaceId: 1, blockId: 1 }`

Deleting a root comment deletes its replies. Unresolved counts are computed from root comments (`parentId: null`, `isResolved: false`).

---

### 2.7 `shares`
Share links for pages. **Two effective modes only:** `isPublic: true` (public read-only) and `isPublic: false` (workspace members only, requires authentication and workspace membership). `permission` is stored for backward compatibility but is reserved and ignored — `comment`/`edit` values never grant anonymous or cross-workspace write access; the UI only creates `view` links.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `pageId` | ObjectId | Ref: pages, Required | Shared page |
| `workspaceId` | ObjectId | Ref: workspaces, Required | Tenant scope |
| `token` | String | Unique, Secure Random | Access token for URL |
| `permission` | String | Enum: `view`, `comment`, `edit` | Reserved compatibility field (ignored for authorization; UI writes `view`) |
| `isPublic` | Boolean | Default: false | `true` = public read-only; `false` = workspace members only |
| `expiresAt` | Date | Nullable | Optional expiration date |
| `createdBy` | ObjectId | Ref: users, Required | Creator of link |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ token: 1 }` (Unique)
- `{ pageId: 1 }`
- `{ workspaceId: 1, pageId: 1 }`

---

### 2.8 `version_snapshots`
Historical snapshots of a page and its blocks. Automatic snapshots are created at most once per 10 minutes of block activity; manual snapshots are created on demand; pre-restore snapshots preserve the page before a restore overwrites it.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `pageId` | ObjectId | Ref: pages, Required | Target page |
| `workspaceId` | ObjectId | Ref: workspaces, Required | Tenant isolation scope |
| `versionNumber` | Number | Integer, Required, unique per page | Monotonic page snapshot counter |
| `title` | String | Nullable, Max 200 chars | User-defined version label (`null` for unnamed/automatic snapshots) |
| `blocksData` | Array of Objects | Required | Serialized array of all blocks at snapshot |
| `isAutomatic` | Boolean | Default: false | True for 10-minute debounced automatic snapshots |
| `isPreRestore` | Boolean | Default: false | True for snapshots captured immediately before a restore |
| `createdBy` | ObjectId | Ref: users, Required | User triggering snapshot |
| `createdAt` | Date | Required | Snapshot timestamp |

**Indexes:**
- `{ pageId: 1, versionNumber: -1 }` (unique)
- `{ pageId: 1, isAutomatic: 1, createdAt: -1 }`

**Retention policy:** On every snapshot creation, automatic snapshots (candidates: `isAutomatic: true`, `title: null`, `isPreRestore: false`) are pruned: the newest 10 automatic snapshots are always kept, beyond those at most one automatic snapshot per UTC day is kept, and only the newest 50 automatic snapshots are considered (older ones are deleted). Pre-restore snapshots (`isPreRestore: true`) are pruned separately to the newest **10 per page**. Manual snapshots (`isAutomatic: false`, `isPreRestore: false`) and named versions (`title != null`, including named automatic snapshots) are not automatically pruned but are capped at **100 per page**: creating a manual snapshot or naming an unnamed automatic snapshot when 100 already exist is rejected with `409 VERSION_LIMIT_REACHED`. Pruning is bounded and idempotent. Snapshots are currently stored uncompressed (gzip compression remains deferred in `DEFERRED_DECISIONS.md`).

---

### 2.9 `notifications`
User alerts for collaborative actions. Recipient dedupe, self-notification exclusion, mention precedence, and a 50-recipient fan-out cap apply per comment event.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `userId` | ObjectId | Ref: users, Required | Recipient |
| `type` | String | Enum: `mention`, `comment`, `invite`, `permission_change` | Notification category |
| `actorId` | ObjectId | Ref: users, Required | Triggering user |
| `pageId` | ObjectId | Ref: pages, Nullable | Relevant page |
| `workspaceId` | ObjectId | Ref: workspaces, Nullable | Relevant workspace |
| `blockId` | String | Nullable, Default: null | Comment thread block ID for deep links |
| `commentId` | String | Nullable, Default: null | Comment ID for deep links |
| `message` | String | Required, Max 500 chars | Display message |
| `isRead` | Boolean | Default: false | Read status |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ userId: 1, isRead: 1, createdAt: -1 }`

---

### 2.10 `import_records`
Audit trail and log for imported files.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `pageId` | ObjectId | Ref: pages, Required | Target page |
| `sourceType` | String | Enum: `chatgpt`, `claude`, `gemini`, `markdown` | Import source format |
| `originalFileName`| String | Required | Uploaded file name |
| `blocksCreated` | Number | Non-negative integer | Total blocks generated |
| `importedBy` | ObjectId | Ref: users, Required | User who executed import |
| `createdAt` | Date | Required | Timestamp |

---

## 3. Confirmed Design Decisions vs. Unresolved Questions

### Confirmed Decisions
1. **Separate `blocks` Collection**: Blocks are stored as discrete documents in a dedicated collection rather than embedded in a single page document array. This enables concurrent block mutations without document lock contention or MongoDB 16MB document size limits.
2. **Stable Block UUIDs**: Blocks use client- or server-generated UUID v4 strings as identifiers, remaining stable through moves and edits.
3. **Soft Deletions**: Pages and workspaces use `isDeleted: true` flags to prevent accidental unrecoverable data loss.
4. **Fractional Order Keys**: Blocks use fractional string ordering (`orderKey`) so moving a block between two existing blocks does not require renumbering subsequent blocks.

### Unresolved Design Questions
- **Snapshot Storage Compression**: Should `version_snapshots.blocksData` be compressed (e.g. gzip / zlib) in MongoDB to save storage on large documents? *(Tracked in DECISIONS.md)*.
- **Trash Purge Window**: Should soft-deleted pages be hard-purged after 30 days automatically via a TTL index or managed via user action?

## Phase 3 databases

Databases store up to 64 ordered columns keyed by stable IDs. The title ID is reserved. Row properties store typed values including ISO date strings or start/end pairs and member IDs. Timestamps come from row metadata. Rows reference pages and carry a version and fractional orderKey. The compound index ends with orderKey and _id for deterministic pagination. Pre-schema databases infer fields from up to 100 rows. Saved views hold a typed config with grouped predicates, sort, grouping, layout and search. Soft deletion hides the database as a unit. Permanent purge removes rows and views, preserving independent page records.

## Phase 4 rich content

Two partial indexes cover block pageRef and inlineMarks.pageRef within the workspace. Reverse lookup excludes deleted blocks and pages and reads current page titles. Search also covers child paragraphs, grid cells, column text, alt text, file names and web addresses.

GridFS uses attachments.files and attachments.chunks. The metadata contains pageId, workspaceId, userId and detected MIME type. Each file is limited to 5 MiB, each uploader to 25 MiB and each workspace to 100 MiB. The quota check and upload queue assume one API instance. Atlas M0 has 512 MB for the entire database including indexes, snapshots and attachments. Deleted blocks and historical snapshots may still reference files, so storage use persists after block deletion. For S3 or Cloudinary, implement the StorageProvider put/get methods, preserve metadata, stable IDs, authorization and quotas, then migrate existing objects before switching reads.
