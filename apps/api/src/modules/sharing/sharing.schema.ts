import { z } from 'zod';
export {
  CreateShareLinkRequestSchema,
  DuplicateSharedPageRequestSchema,
  type CreateShareLinkRequest,
  type DuplicateSharedPageRequest
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const SharePageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();

export const ShareLinkIdParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid share link ID format')
  })
  .strict();

export const ShareTokenParamSchema = z
  .object({
    token: z
      .string()
      .trim()
      .min(16, 'Invalid share token format')
      .max(128, 'Invalid share token format')
  })
  .strict();
