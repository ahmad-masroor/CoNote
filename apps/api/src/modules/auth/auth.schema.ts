import { z } from 'zod';

export {
  LoginRequestSchema,
  LogoutRequestSchema,
  RefreshTokenRequestSchema,
  RegisterRequestSchema
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const SessionIdParamSchema = z.object({
  sessionId: z.string().regex(OBJECT_ID_REGEX, 'Invalid session ID format')
});
