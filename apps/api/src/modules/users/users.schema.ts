import { z } from 'zod';
import { UpdateProfileRequestSchema } from '@conote/contracts';

export { UpdateProfileRequestSchema };

export const UserSearchQuerySchema = z
  .object({
    email: z.string().trim().min(1).max(200).optional(),
    q: z.string().trim().min(1).max(200).optional()
  })
  .strict()
  .refine((query) => Boolean(query.email || query.q), {
    message: 'Provide an email or q search parameter'
  });

export type UserSearchQuery = z.infer<typeof UserSearchQuerySchema>;
