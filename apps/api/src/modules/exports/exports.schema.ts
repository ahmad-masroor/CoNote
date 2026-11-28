import { z } from 'zod';
export {
  ExportFormatSchema,
  ExportPageQuerySchema,
  type ExportFormat,
  type ExportPageQuery
} from '@conote/contracts';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const ExportPageParamSchema = z
  .object({
    id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
  })
  .strict();
