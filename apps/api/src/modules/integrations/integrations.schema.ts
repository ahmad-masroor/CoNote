import { z } from 'zod';
import { ChatImportRequestSchema } from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const WorkspaceIdParamSchema = z.object({
  wId: z.string().regex(OBJECT_ID_REGEX, 'Invalid workspace ID format')
});

export const ChatImportBodySchema = ChatImportRequestSchema.strict();

export type ChatImportBody = z.infer<typeof ChatImportBodySchema>;
