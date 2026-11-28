import { AppError } from '../../../middleware/errorHandler.js';
import { MAX_BLOCK_CONTENT_LENGTH } from '../../blocks/blocks.schema.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_OBJECT_DEPTH = 32;

/**
 * Recursively validates imported JSON structures against prototype-pollution keys
 * and excessive nesting depth before parser traversal.
 */
export function assertSafeObjectStructure(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>()
): void {
  if (depth > MAX_OBJECT_DEPTH) {
    throw new AppError(
      `Imported payload exceeds maximum nesting depth of ${MAX_OBJECT_DEPTH}`,
      400,
      'INVALID_IMPORT_PAYLOAD'
    );
  }

  if (typeof value !== 'object' || value === null) {
    return;
  }

  if (seen.has(value)) {
    throw new AppError('Circular structure in imported payload', 400, 'INVALID_IMPORT_PAYLOAD');
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      assertSafeObjectStructure(item, depth + 1, seen);
    }
    return;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new AppError(
        `Disallowed property key "${key}" in imported payload`,
        400,
        'INVALID_IMPORT_PAYLOAD'
      );
    }
    assertSafeObjectStructure((value as Record<string, unknown>)[key], depth + 1, seen);
  }
}

export function safeJsonParse(raw: string): unknown {
  if (/["'](?:__proto__|constructor|prototype)["']\s*:/.test(raw)) {
    // Perform object-level validation even if string literal matches inside text;
    // reject only actual forbidden property names after JSON parsing below, except __proto__
    // which Object.getOwnPropertyNames catches reliably if parsed via standard JSON.parse.
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw, (key, val) => {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new AppError(
          `Disallowed property key "${key}" in imported JSON`,
          400,
          'INVALID_IMPORT_PAYLOAD'
        );
      }
      return val;
    });
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError('Imported JSON file is malformed', 400, 'INVALID_IMPORT_PAYLOAD');
  }

  assertSafeObjectStructure(parsed);
  return parsed;
}

/**
 * Strips executable HTML blocks, dangerous inline event handlers, and scriptable URI schemes
 * (javascript:, vbscript:, data:text/html) without mangling plain code expressions.
 */
export function sanitizeImportedText(input: string, maxLength = MAX_BLOCK_CONTENT_LENGTH): string {
  let clean = input.replace(/\r\n?/g, '\n');

  // Remove script/style/iframe/object/embed tags iteratively to block nested bypasses.
  let previous: string;
  do {
    previous = clean;
    clean = clean
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
      .replace(/<\/?(script|style|iframe|object|embed|meta|base|form)\b[^>]*>/gi, '');
  } while (clean !== previous);

  // Strip inline HTML event attributes like onerror= / onclick= inside HTML-like tags.
  clean = clean.replace(
    /(<[a-z][^>]*?)\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    '$1'
  );

  // Neutralize scriptable URI schemes even when padded with ASCII whitespace/control characters.
  clean = clean.replace(
    /(?:(?:j[\s\u0000-\u001f]*a[\s\u0000-\u001f]*v[\s\u0000-\u001f]*a[\s\u0000-\u001f]*s[\s\u0000-\u001f]*c[\s\u0000-\u001f]*r[\s\u0000-\u001f]*i[\s\u0000-\u001f]*p[\s\u0000-\u001f]*t|v[\s\u0000-\u001f]*b[\s\u0000-\u001f]*s[\s\u0000-\u001f]*c[\s\u0000-\u001f]*r[\s\u0000-\u001f]*i[\s\u0000-\u001f]*p[\s\u0000-\u001f]*t)\s*:|data\s*:\s*text\/html\s*[,;:]?)/gi,
    '#blocked:'
  );

  clean = clean.trim();
  if (clean.length > maxLength) {
    clean = clean.slice(0, maxLength);
  }
  return clean;
}

export function sanitizeFileName(rawName: string | undefined, fallback: string): string {
  if (!rawName || rawName.trim().length === 0) {
    return fallback;
  }
  const base = rawName.split(/[/\\]/).pop() ?? fallback;
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim().slice(0, 200);
  return cleaned.length > 0 ? cleaned : fallback;
}
