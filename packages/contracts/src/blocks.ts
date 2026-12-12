import { z } from 'zod';

export const BlockTypeEnum = z.enum([
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bullet_list',
  'numbered_list',
  'checklist',
  'code_block',
  'quote',
  'divider',
  'callout'
]);

export type BlockType = z.infer<typeof BlockTypeEnum>;

export const BlockFontEnum = z.enum(['sans', 'serif', 'mono']);
export const InlineMarkRangeSchema = z.object({
  from: z.number().int().min(0).max(50000),
  to: z.number().int().min(1).max(50000),
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  font: BlockFontEnum.optional()
}).strict().refine(mark => mark.from < mark.to && !!(mark.bold || mark.italic || mark.underline || mark.font),
  'A format range must style at least one character');

export type InlineMarkRange = z.infer<typeof InlineMarkRangeSchema>;

export const BlockPropertiesSchema = z.object({
  checked: z.boolean().optional(),
  language: z.string().optional(),
  calloutType: z.enum(['info', 'warning', 'tip', 'caution']).optional(),
  level: z.number().int().min(1).max(3).optional(),
  inlineMarks: z.array(InlineMarkRangeSchema).max(128).refine(
    marks => marks.every((mark, i) => !i || mark.from >= marks[i - 1].to),
    'Format ranges must be in order and may not overlap'
  ).optional()
}).catchall(z.unknown());

export type BlockProperties = z.infer<typeof BlockPropertiesSchema>;

export const BlockSchema = z.object({
  id: z.string().uuid(),
  pageId: z.string(),
  workspaceId: z.string(),
  type: BlockTypeEnum,
  content: z.string(),
  properties: BlockPropertiesSchema.default({}),
  orderKey: z.string().min(1), // Fractional index or deterministic position key
  version: z.number().int().nonnegative(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type Block = z.infer<typeof BlockSchema>;

const editId = z.string().uuid();
const editPosition = z.object({ afterBlockId: editId.nullable() });
const editContent = z.object({ type: BlockTypeEnum, content: z.string().max(50000), properties: BlockPropertiesSchema });
const editVersion = z.object({ expectedVersion: z.number().int().nonnegative() });

export const PageBlockBatchSchema = z.object({
  batchId: editId,
  edits: z.array(z.discriminatedUnion('kind', [
    editContent.merge(editPosition).extend({ kind: z.literal('insert'), id: editId }).strict(),
    editContent.merge(editVersion).extend({ kind: z.literal('update'), id: editId, afterBlockId: editPosition.shape.afterBlockId.optional() }).strict(),
    editVersion.extend({ kind: z.literal('delete'), id: editId }).strict(),
    editContent.merge(editPosition).merge(editVersion).extend({ kind: z.literal('restore'), id: editId }).strict()
  ])).min(1).max(1000)
}).strict().superRefine(({ edits }, ctx) => {
  const ids = new Set<string>();
  for (const [i, edit] of edits.entries()) {
    const issue = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path: ['edits', i, ...path], message });
    if (ids.has(edit.id)) issue(['id'], 'A batch may edit each block once');
    ids.add(edit.id);
    if (edit.kind === 'delete') continue;
    if (edit.afterBlockId === edit.id) issue(['afterBlockId'], 'A block cannot follow itself');
    const marks = edit.properties.inlineMarks;
    if (edit.type === 'divider' && edit.content) issue(['content'], 'Divider block content must be empty');
    if (marks?.length && (edit.type === 'divider' || edit.type === 'code_block' || marks[marks.length - 1].to > edit.content.length)) {
      issue(['properties', 'inlineMarks'], 'Format ranges must be within a text block');
    }
  }
});

export type PageBlockBatch = z.infer<typeof PageBlockBatchSchema>;
export type PageBlockEdit = PageBlockBatch['edits'][number];
export type PageBlockBatchResult = { changes: { id: string; version: number; deleted: boolean }[] };
export type PageBlockEditingCapabilities = { atomicEdits: boolean };

export const BlockOperationTypeEnum = z.enum([
  'insert',
  'update',
  'delete',
  'move'
]);

export type BlockOperationType = z.infer<typeof BlockOperationTypeEnum>;

export const BlockOperationSchema = z.object({
  opId: z.string().uuid(),
  type: BlockOperationTypeEnum,
  blockId: z.string().uuid(),
  pageId: z.string(),
  workspaceId: z.string(),
  expectedVersion: z.number().int().nonnegative(),
  payload: z.object({
    type: BlockTypeEnum.optional(),
    content: z.string().optional(),
    properties: BlockPropertiesSchema.optional(),
    orderKey: z.string().optional()
  }),
  clientId: z.string(),
  timestamp: z.string().datetime()
});

export type BlockOperation = z.infer<typeof BlockOperationSchema>;
