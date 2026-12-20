import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const OPENAPI_PATH = fileURLToPath(
  new URL('../../../docs/contracts/openapi.yaml', import.meta.url)
);

type JsonObject = Record<string, unknown>;

function collectLocalRefs(value: unknown, refs: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectLocalRefs(item, refs);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const record = value as JsonObject;
  if (typeof record.$ref === 'string' && record.$ref.startsWith('#/')) {
    refs.push(record.$ref);
  }
  for (const child of Object.values(record)) collectLocalRefs(child, refs);
}

function resolveLocalRef(document: JsonObject, ref: string): unknown {
  const segments = ref
    .slice(2)
    .split('/')
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current: unknown = document;
  for (const segment of segments) {
    if (!current || typeof current !== 'object' || !(segment in (current as JsonObject))) {
      return undefined;
    }
    current = (current as JsonObject)[segment];
  }
  return current;
}

describe('OpenAPI contract document', () => {
  const document = parse(readFileSync(OPENAPI_PATH, 'utf8')) as JsonObject;
  const paths = document.paths as Record<string, Record<string, unknown>>;

  it('parses as YAML and declares the required collaboration paths', () => {
    expect(typeof document.openapi).toBe('string');
    expect(String(document.openapi)).toMatch(/^3\./);
    expect(Object.keys(paths).length).toBeGreaterThan(30);
    expect(paths['/api/v1/pages/{id}/comments']?.get).toBeDefined();
    expect(paths['/api/v1/pages/{id}/import-records']?.get).toBeDefined();
    expect(paths['/api/v1/pages/{id}/import-records']?.get).toBeDefined();
    expect(paths['/api/v1/workspaces/{id}/comments/unresolved-counts']?.get).toBeDefined();
    expect(paths['/api/v1/pages/{id}/yjs-ticket']?.post).toBeDefined();
    expect(paths['/api/v1/versions/{id}']?.patch).toBeDefined();
    expect(paths['/api/v1/users/search']).toBeUndefined();
    expect(paths['/api/v1/pages/{id}/access']?.get).toBeDefined();
    expect(paths['/api/v1/pages/{id}/duplicate']?.post).toBeDefined();
    expect(paths['/api/v1/pages/{id}/permanent']?.delete).toBeDefined();
    expect(paths['/api/v1/share-links/{token}/duplicate']?.post).toBeDefined();
    expect(paths['/api/v1/workspaces/{id}/trash']?.get).toBeDefined();
    expect(paths['/api/v1/workspaces/{id}/trash']?.delete).toBeDefined();
  });

  it('has no broken local $ref pointers', () => {
    const refs: string[] = [];
    collectLocalRefs(document, refs);
    expect(refs.length).toBeGreaterThan(0);
    const broken = [...new Set(refs)].filter((ref) => resolveLocalRef(document, ref) === undefined);
    expect(broken).toEqual([]);
  });
});
