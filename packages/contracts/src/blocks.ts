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
  'callout',
  'toggle', 'table', 'image', 'file', 'bookmark', 'embed', 'equation',
  'columns', 'page_link', 'toc', 'database_view'
]);

export type BlockType = z.infer<typeof BlockTypeEnum>;

export const BlockFontEnum = z.enum(['sans', 'serif', 'mono']);
const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const WebUrlSchema = z.string().max(2048).url().regex(/^https?:\/\//i);
export const EmbedUrlSchema = WebUrlSchema.refine(value => {
  try {
    const url = new URL(value);
    return (url.origin === 'https://www.youtube-nocookie.com' && /^\/embed\/[a-zA-Z0-9_-]+$/.test(url.pathname)) ||
      (url.origin === 'https://player.vimeo.com' && /^\/video\/\d+$/.test(url.pathname));
  } catch { return false; }
});
export const InlineMarkRangeSchema = z.object({
  from: z.number().int().min(0).max(50000),
  to: z.number().int().min(1).max(50000),
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  code: z.literal(true).optional(),
  strike: z.literal(true).optional(),
  highlight: color.optional(),
  textColor: color.optional(),
  link: WebUrlSchema.optional(),
  pageRef: objectId.optional(),
  mention: objectId.optional(),
  date: z.string().date().optional(),
  math: z.literal(true).optional(),
  font: BlockFontEnum.optional()
}).strict().refine(mark => mark.from < mark.to && Object.values(mark).filter(v => v !== undefined).length > 2,
  'A format range must style at least one character');

export type InlineMarkRange = z.infer<typeof InlineMarkRangeSchema>;

export const BlockPropertiesSchema = z.object({
  checked: z.boolean().optional(),
  indent: z.number().int().min(0).max(8).optional(),
  color: color.optional(),
  children: z.array(z.string().max(4000)).max(100).optional(),
  grid: z.array(z.array(z.string().max(2000)).min(1).max(24)).min(1).max(100)
    .refine(rows => rows.every(row => row.length === rows[0].length)).optional(),
  header: z.boolean().optional(),
  columns: z.array(z.array(z.string().max(4000)).max(100)).min(2).max(4).optional(),
  assetId: objectId.optional(),
  fileName: z.string().max(255).optional(),
  alt: z.string().max(500).optional(),
  width: z.number().int().min(10).max(100).optional(),
  url: WebUrlSchema.optional(),
  pageRef: objectId.optional(),
  databaseId: objectId.optional(),
  viewId: objectId.optional(),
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

export const BacklinksSchema = z.array(z.object({ id:objectId, title:z.string() }));
export type Backlinks = z.infer<typeof BacklinksSchema>;
export const AttachmentSchema = z.object({
  id:objectId, mime:z.enum(['image/png','image/jpeg','image/gif','image/webp','application/pdf','text/plain']),
  size:z.number().int().positive().max(5*1024*1024)
});
export type Attachment = z.infer<typeof AttachmentSchema>;
export const FileParamsSchema = z.object({ id:objectId, fileId:objectId });
