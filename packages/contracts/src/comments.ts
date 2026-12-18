import { z } from 'zod';
import { UserSummarySchema } from './auth.js';

export const CommentSchema = z.object({
  id: z.string(),
  blockId: z.string().uuid(),
  pageId: z.string(),
  workspaceId: z.string(),
  authorId: z.string(),
  author: UserSummarySchema.optional(),
  content: z.string(),
  isResolved: z.boolean(),
  resolvedBy: z.string().nullable(),
  parentId: z.string().nullable().optional(),
  mentions: z.array(z.string()).optional(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export type Comment = z.infer<typeof CommentSchema>;

export const MAX_COMMENT_MENTIONS = 20;

export const CreateCommentRequestSchema = z
  .object({
    content: z
      .string({ required_error: 'Comment content is required' })
      .trim()
      .min(1, 'Comment content cannot be empty')
      .max(2000, 'Comment content cannot exceed 2000 characters'),
    parentId: z
      .string()
      .trim()
      .min(1, 'Reply parentId must not be empty')
      .max(64, 'Reply parentId is too long')
      .nullable()
      .optional(),
    mentions: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'Mentioned user ID must not be empty')
          .max(64, 'Mentioned user ID is too long')
      )
      .max(MAX_COMMENT_MENTIONS, `A comment can mention at most ${MAX_COMMENT_MENTIONS} users`)
      .default([])
  })
  .strict();

export type CreateCommentRequest = z.infer<typeof CreateCommentRequestSchema>;

export const ListPageCommentsQuerySchema = z
  .object({
    includeResolved: z.enum(['true', 'false']).optional()
  })
  .strict();

export type ListPageCommentsQuery = z.infer<typeof ListPageCommentsQuerySchema>;

export const PageCommentMetaSchema = z.object({
  unresolvedThreads: z.number().int().nonnegative(),
  total: z.number().int().nonnegative()
});

export type PageCommentMeta = z.infer<typeof PageCommentMetaSchema>;

export const UnresolvedCommentCountsSchema = z.record(
  z.string(),
  z.number().int().nonnegative()
);

export type UnresolvedCommentCounts = z.infer<typeof UnresolvedCommentCountsSchema>;

export const UpdateCommentRequestSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, 'Comment content cannot be empty')
      .max(2000, 'Comment content cannot exceed 2000 characters')
      .optional(),
    isResolved: z.boolean().optional()
  })
  .strict()
  .refine((data) => data.content !== undefined || data.isResolved !== undefined, {
    message: 'At least one comment field (content or isResolved) must be provided'
  });

export type UpdateCommentRequest = z.infer<typeof UpdateCommentRequestSchema>;
