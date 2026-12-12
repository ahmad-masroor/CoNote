import { z } from 'zod';
import { BlockPropertiesSchema, BlockTypeEnum, PageBlockBatchSchema } from '@conote/contracts';
import { isValidOrderKey } from './fractionalOrder.js';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
export const MAX_BLOCK_CONTENT_LENGTH = 50000;
export const MAX_BLOCK_PROPERTIES_BYTES = 16384;
const FORBIDDEN_PROPERTY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function findForbiddenObjectKey(value: unknown, seen = new Set<unknown>()): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (seen.has(value)) {
    return null;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenObjectKey(item, seen);
      if (found) return found;
    }
    return null;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_PROPERTY_KEYS.has(key)) {
      return key;
    }
    const nested = (value as Record<string, unknown>)[key];
    const found = findForbiddenObjectKey(nested, seen);
    if (found) return found;
  }

  return null;
}

const SafeBlockPropertiesSchema = z
  .unknown()
  .superRefine((rawProps, ctx) => {
    const forbidden = findForbiddenObjectKey(rawProps);
    if (forbidden) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Disallowed property key "${forbidden}"`
      });
    }
  })
  .pipe(BlockPropertiesSchema)
  .superRefine((props, ctx) => {
    try {
      const serializedBytes = Buffer.byteLength(JSON.stringify(props), 'utf8');
      if (serializedBytes > MAX_BLOCK_PROPERTIES_BYTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Block properties exceed maximum size of ${MAX_BLOCK_PROPERTIES_BYTES} bytes`
        });
      }
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Block properties must be JSON-serializable'
      });
    }
  });

export const PageBlockBatchBodySchema = z.unknown().superRefine((input, ctx) => {
  const edits = (input as { edits?: unknown } | null | undefined)?.edits;
  if (!Array.isArray(edits)) return;

  // Check raw keys before the contract's object parser can drop them.
  for (const [index, edit] of edits.entries()) {
    if (!edit || typeof edit !== 'object' || !('properties' in edit)) continue;
    const result = SafeBlockPropertiesSchema.safeParse(edit.properties);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ ...issue, path: ['edits', index, 'properties', ...issue.path] });
      }
    }
  }
}).pipe(PageBlockBatchSchema);

const OrderKeySchema = z
  .string()
  .min(1, 'orderKey must not be empty')
  .max(256, 'orderKey must be at most 256 characters')
  .refine(isValidOrderKey, 'orderKey must use base-62 alphanumeric characters');

export const PageBlocksParamSchema = z.object({
  id: z.string().regex(OBJECT_ID_REGEX, 'Invalid page ID format')
});

export const BlockIdParamSchema = z.object({
  id: z.string().uuid('Invalid block ID format')
});

export const CreateBlockBodySchema = z
  .object({
    id: z.string().uuid('Invalid block ID format').optional(),
    type: BlockTypeEnum,
    content: z
      .string()
      .max(MAX_BLOCK_CONTENT_LENGTH, `Block content must be at most ${MAX_BLOCK_CONTENT_LENGTH} characters`)
      .default(''),
    properties: SafeBlockPropertiesSchema.default({}),
    orderKey: OrderKeySchema.optional(),
    afterBlockId: z.string().uuid('Invalid afterBlockId format').nullable().optional(),
    beforeBlockId: z.string().uuid('Invalid beforeBlockId format').nullable().optional()
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.orderKey !== undefined &&
      (data.afterBlockId !== undefined || data.beforeBlockId !== undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['orderKey'],
        message: 'Provide either explicit orderKey or neighbor references (afterBlockId/beforeBlockId), not both'
      });
    }

    if (data.type === 'divider' && data.content !== '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['content'],
        message: 'Divider block content must be empty'
      });
    }
  });

export type CreateBlockBody = z.infer<typeof CreateBlockBodySchema>;

export const UpdateBlockBodySchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    type: BlockTypeEnum.optional(),
    content: z
      .string()
      .max(MAX_BLOCK_CONTENT_LENGTH, `Block content must be at most ${MAX_BLOCK_CONTENT_LENGTH} characters`)
      .optional(),
    properties: SafeBlockPropertiesSchema.optional()
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.type === undefined && data.content === undefined && data.properties === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At least one block field (type, content, or properties) must be provided'
      });
    }

    if (data.type === 'divider' && data.content !== undefined && data.content !== '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['content'],
        message: 'Divider block content must be empty'
      });
    }
  });

export type UpdateBlockBody = z.infer<typeof UpdateBlockBodySchema>;

export const MoveBlockBodySchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    orderKey: OrderKeySchema.optional(),
    afterBlockId: z.string().uuid('Invalid afterBlockId format').nullable().optional(),
    beforeBlockId: z.string().uuid('Invalid beforeBlockId format').nullable().optional()
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasNeighbors = data.afterBlockId !== undefined || data.beforeBlockId !== undefined;
    if (data.orderKey !== undefined && hasNeighbors) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['orderKey'],
        message: 'Provide either explicit orderKey or neighbor references, not both'
      });
    }
    if (data.orderKey === undefined && !hasNeighbors) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide orderKey, afterBlockId, or beforeBlockId to move a block'
      });
    }
  });

export type MoveBlockBody = z.infer<typeof MoveBlockBodySchema>;

export const DeleteBlockBodySchema = z
  .object({
    expectedVersion: z.number().int().nonnegative().optional()
  })
  .strict()
  .optional();

export const DeleteBlockQuerySchema = z
  .object({
    expectedVersion: z.coerce.number().int().nonnegative().optional()
  })
  .strict();
