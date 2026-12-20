import { z } from 'zod';
export {
  CreateCommentRequestSchema,
  ListPageCommentsQuerySchema,
  UpdateCommentRequestSchema,
  type CreateCommentRequest,
  type ListPageCommentsQuery,
  type UpdateCommentRequest
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const BlockCommentsParamSchema = z
  .object({
    id: z.string().uuid('Invalid block ID format')
  })
  .strict();

export const PageCommentsParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();

export const WorkspaceCommentsParamSchema = z
  .object({
    wId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
  })
  .strict();

export const CommentIdParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid comment ID format')
  })
  .strict();
