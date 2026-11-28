import { z } from 'zod';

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

export const CreateShareLinkBodySchema = z
  .object({
    permission: z.enum(['view', 'comment', 'edit']).default('view'),
    isPublic: z.boolean().default(true),
    expiresAt: z
      .string()
      .datetime({ message: 'expiresAt must be a valid ISO-8601 datetime' })
      .nullable()
      .optional()
      .refine(
        (value) => !value || new Date(value).getTime() > Date.now(),
        'expiresAt must be in the future'
      )
  })
  .strict();

export type CreateShareLinkBody = z.infer<typeof CreateShareLinkBodySchema>;
