import { z } from 'zod';
import { BlockSchema } from './blocks.js';
import { PageSchema } from './pages.js';

export const ExportFormatSchema = z.enum(['markdown', 'json']);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;

export const ExportPageQuerySchema = z
  .object({
    format: ExportFormatSchema.default('json')
  })
  .strict();

export type ExportPageQuery = z.infer<typeof ExportPageQuerySchema>;

export const ExportPageJsonDataSchema = z.object({
  page: PageSchema,
  blocks: z.array(BlockSchema)
});

export type ExportPageJsonData = z.infer<typeof ExportPageJsonDataSchema>;
