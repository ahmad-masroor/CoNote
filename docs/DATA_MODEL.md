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
Discussion threads attached to a specific block.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `blockId` | String (UUID)| Required | Target block |
| `pageId` | ObjectId | Ref: pages, Required | Owning page |
| `authorId` | ObjectId | Ref: users, Required | Comment author |
| `content` | String | Required, Max 2000 chars | Comment body text |
| `isResolved` | Boolean | Default: false | Thread resolution status |
| `resolvedBy` | ObjectId | Ref: users, Nullable | Resolving user |
| `createdAt` | Date | Required | Timestamp |
| `updatedAt` | Date | Required | Timestamp |

**Indexes:**
- `{ blockId: 1, createdAt: 1 }`
- `{ pageId: 1, isResolved: 1 }`

---

### 2.7 `shares`
Public and restricted access links for pages.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `pageId` | ObjectId | Ref: pages, Required | Shared page |
| `token` | String | Unique, Secure Random | Access token for URL |
| `permission` | String | Enum: `view`, `comment`, `edit` | Granted access tier |
| `isPublic` | Boolean | Default: false | Accessible without login |
| `expiresAt` | Date | Nullable | Optional expiration date |
| `createdBy` | ObjectId | Ref: users, Required | Creator of link |
| `createdAt` | Date | Required | Timestamp |

**Indexes:**
- `{ token: 1 }` (Unique)
- `{ pageId: 1 }`

---

### 2.8 `version_snapshots`
Historical snapshots of a page and its blocks.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `pageId` | ObjectId | Ref: pages, Required | Target page |
| `versionNumber` | Number | Integer, Required | Monotonic page snapshot counter |
| `title` | String | Optional | User-defined version label |
| `blocksData` | Array of Objects | Required | Serialized array of all blocks at snapshot |
| `createdBy` | ObjectId | Ref: users, Required | User triggering snapshot |
| `createdAt` | Date | Required | Snapshot timestamp |

**Indexes:**
- `{ pageId: 1, versionNumber: -1 }`

---

### 2.9 `notifications`
User alerts for collaborative actions.

| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `_id` | ObjectId | Primary Key | Identifier |
| `userId` | ObjectId | Ref: users, Required | Recipient |
| `type` | String | Enum: `mention`, `comment`, `invite`, `permission_change` | Notification category |
| `actorId` | ObjectId | Ref: users, Required | Triggering user |
| `pageId` | ObjectId | Ref: pages, Nullable | Relevant page |
| `message` | String | Required | Display message |
| `isRead` | Boolean | Default: false | Read status |
| `createdAt` | Date | Required | Timestamp |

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
