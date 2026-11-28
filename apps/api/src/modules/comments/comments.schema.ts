import { z } from 'zod';
export {
  CreateCommentRequestSchema,
  UpdateCommentRequestSchema,
  type CreateCommentRequest,
  type UpdateCommentRequest
} from '@conote/contracts';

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
