import { z } from 'zod';
export {
  WorkspaceSearchRequestSchema,
  type WorkspaceSearchRequest
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const WorkspaceSearchParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
  })
  .strict();
