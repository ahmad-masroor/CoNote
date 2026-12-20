import { z } from 'zod';
import { UpdateProfileRequestSchema } from '@conote/contracts';

export { UpdateProfileRequestSchema };

export const WorkspacePreferencesParamsSchema = z.object({
  workspaceId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid workspace ID format')
}).strict();
