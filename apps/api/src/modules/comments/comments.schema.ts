import { z } from 'zod';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const BlockCommentsParamSchema = z
  .object({
    id: z.string().uuid('Invalid block ID format')
  })
  .strict();

export const CommentIdParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid comment ID format')
  })
  .strict();

export const CreateCommentBodySchema = z
  .object({
    content: z
      .string({ required_error: 'Comment content is required' })
      .trim()
      .min(1, 'Comment content cannot be empty')
      .max(2000, 'Comment content cannot exceed 2000 characters')
  })
  .strict();

export type CreateCommentBody = z.infer<typeof CreateCommentBodySchema>;

export const UpdateCommentBodySchema = z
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

export type UpdateCommentBody = z.infer<typeof UpdateCommentBodySchema>;
