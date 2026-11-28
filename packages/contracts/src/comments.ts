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
  createdAt: z.string(),
  updatedAt: z.string()
});

export type Comment = z.infer<typeof CommentSchema>;

export const CreateCommentRequestSchema = z
  .object({
    content: z
      .string({ required_error: 'Comment content is required' })
      .trim()
      .min(1, 'Comment content cannot be empty')
      .max(2000, 'Comment content cannot exceed 2000 characters')
  })
  .strict();

export type CreateCommentRequest = z.infer<typeof CreateCommentRequestSchema>;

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
