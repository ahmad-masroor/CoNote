# CoNote Deferred Architecture & Operational Decisions

This document captures engineering tradeoffs and infrastructure features intentionally deferred from Stage 5 so the current codebase stays simple, predictable on single-node deployments, and ready for production hardening later.

---

## 1. Trash Soft-Delete Auto-Purge

**Current Behavior:** Soft-deleted pages (`isDeleted: true`, `deletedAt`) and their descendants remain indefinitely in MongoDB so users can restore subtrees via `POST /api/v1/pages/:id/restore`.

**Options Considered:**
- **Option A — 30-Day MongoDB TTL Index:** Add a partial TTL index `{ deletedAt: 1 }` with `expireAfterSeconds: 2592000` scoped to `{ isDeleted: true }`, plus a cascade cleanup hook for child blocks, comments, and shares.
- **Option B — User-Initiated Permanent Delete ("Empty Trash"):** Expose `DELETE /api/v1/pages/:id?permanent=true` (admin/owner) and an explicit workspace "Empty Trash" action.
- **Option C — Workspace-Configurable Retention Policy:** Store `trashRetentionDays` on `WorkspaceSettings` and execute periodic cleanup jobs.

**Deferred Recommendation:** Combine **Option B** (explicit permanent delete for user control) with **Option A** (30-day TTL or scheduled worker once orphaned block/comment cascade deletion is implemented) so storage remains bounded without surprising users during active sprints.

---

## 2. Version Snapshot Gzip Compression

**Current Behavior:** `VersionSnapshotModel.blocksData` stores the active page blocks as a standard MongoDB `Mixed` array of DTO objects (capped implicitly by `MAX_BLOCKS_PER_PAGE = 5000`). Both manual snapshots and 10-minute debounced automatic snapshots (`isAutomatic: true`) store uncompressed JSON documents for straightforward querying and diff/restore logic.

**Deferred Design:**
- Compress serialized `blocksData` via `zlib.gzipSync` into a `Buffer` (`blocksDataCompressed`) when block payloads exceed a threshold (e.g., >16 KB) or universally, and inflate via `zlib.gunzipSync` in `getPageVersionById` / `restorePageVersion`.
- **Tradeoff:** Saves 60–85% MongoDB storage and working-set RAM for large documents at the expense of ~1–3ms CPU per snapshot read/write and inability to inspect `blocksData` directly in MongoDB queries.

---

## 3. MongoDB Replica Set Requirement for Multi-Document ACID Transactions

**Current Behavior:** `withOptionalTransaction` (`apps/api/src/db/transaction.ts`) executes inside a Mongoose `ClientSession` transaction when running against a MongoDB replica set, and automatically detects standalone MongoDB topologies (logging a warning and falling back to compensating writes, such as during `transferWorkspaceOwnership` and `softDeletePageSubtree`).

**Production Requirement:**
- Standalone MongoDB cannot run multi-document ACID transactions (`IllegalOperation` / error codes `20`, `263`, or retryable-write rejection).
- Production deployments **must** provision a MongoDB Replica Set (e.g., MongoDB Atlas or a 3-node replica set), and CI should add a replica-set matrix job alongside the standalone integration suite to exercise true `session.commitTransaction()` / rollback paths.

---

## 4. Redis for Multi-Instance Horizontal Scaling

**Current Behavior:** The API keeps several runtime state structures in process memory:
- `express-rate-limit` default `MemoryStore` (`apps/api/src/middleware/rateLimit.ts`)
- Socket.IO room fanout and user-connection tracking (`apps/api/src/modules/realtime/socket.server.ts`)
- Active document presence (`PresenceStore`), block operation idempotency (`OpIdCache`), and cursor throttling (`CursorThrottle`)

**Scaling Plan (Multi-Instance / Load-Balanced Deployment):**
- Provision a shared Redis cluster (`ioredis`).
- Attach `rate-limit-redis` stores to auth, API, and import rate limiters so limits apply globally across all API replicas.
- Attach `@socket.io/redis-adapter` for cross-node room broadcasts (`page:<id>`, `workspace:<id>`, `user:<id>`) and cross-node permission eviction.
- Move `PresenceStore` (per-page hashes with TTL) and `OpIdCache` (short-TTL keys) into Redis so reconnects/retries hitting a different instance preserve presence and idempotency.
