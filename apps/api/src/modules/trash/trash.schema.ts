import { z } from 'zod';
export {
  ListTrashQuerySchema,
  type ListTrashQuery
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const WorkspaceTrashParamSchema = z
  .object({
    wId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
  })
  .strict();

export const TrashPageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();
