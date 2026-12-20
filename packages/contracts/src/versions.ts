import { z } from 'zod';
import { UserSummarySchema } from './auth.js';
import { BlockSchema } from './blocks.js';

// ---------------------------------------------------------------------------
// DTO Schemas
// ---------------------------------------------------------------------------
export const VersionSnapshotSummarySchema = z.object({
  id: z.string(),
  pageId: z.string(),
  workspaceId: z.string(),
  versionNumber: z.number().int().positive(),
  title: z.string().nullable(),
  blockCount: z.number().int().nonnegative(),
  isAutomatic: z.boolean(),
  isPreRestore: z.boolean().optional(),
  author: UserSummarySchema.optional(),
  createdBy: z.string(),
  createdAt: z.string()
});

export type VersionSnapshotSummary = z.infer<typeof VersionSnapshotSummarySchema>;

export const VersionSnapshotDetailSchema = VersionSnapshotSummarySchema.extend({
  blocksData: z.array(BlockSchema)
});

export type VersionSnapshotDetail = z.infer<typeof VersionSnapshotDetailSchema>;

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------
export const CreateVersionRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Version title must not be empty')
      .max(200, 'Version title must be at most 200 characters')
      .nullable()
      .optional()
  })
  .strict();

export type CreateVersionRequest = z.infer<typeof CreateVersionRequestSchema>;

export const UpdateVersionRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Version title must not be empty')
      .max(200, 'Version title must be at most 200 characters')
  })
  .strict();

export type UpdateVersionRequest = z.infer<typeof UpdateVersionRequestSchema>;
