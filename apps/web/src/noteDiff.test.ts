import { describe, expect, it } from 'vitest';
import type { Block } from '@conote/contracts';
import { blockDiffSummary, diffBlocks, diffText } from './noteDiff';

function block(id: string, content: string, type: Block['type'] = 'paragraph'): Block {
  return {
    id,
    pageId: 'page-1',
    workspaceId: 'ws-1',
    type,
    content,
    properties: {},
    orderKey: id,
    version: 1,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

describe('diffText', () => {
  it('returns no parts for identical empty strings and a single equal part otherwise', () => {
    expect(diffText('', '')).toEqual([]);
    expect(diffText('same text', 'same text')).toEqual([{ kind: 'equal', value: 'same text' }]);
  });

  it('marks word insertions and deletions', () => {
    const parts = diffText('The quick brown fox', 'The quick red fox');
    expect(parts.some((part) => part.kind === 'delete' && part.value.includes('brown'))).toBe(true);
    expect(parts.some((part) => part.kind === 'insert' && part.value.includes('red'))).toBe(true);
    expect(parts.map((part) => part.value).join('')).toContain('The quick');
  });

  it('falls back to a bounded prefix/suffix diff for very large blocks', () => {
    const before = Array.from({ length: 600 }, (_, index) => `word${index}`).join(' ');
    const after = before.replace('word300', 'changed300');
    const parts = diffText(before, after);
    expect(parts.some((part) => part.kind === 'insert' && part.value.includes('changed300'))).toBe(true);
    expect(parts.some((part) => part.kind === 'delete' && part.value.includes('word300'))).toBe(true);
  });
});

describe('diffBlocks', () => {
  it('reports added, removed, changed, and unchanged blocks with inline text diff', () => {
    const snapshot = [block('a', 'Alpha', 'heading_1'), block('b', 'Remove me'), block('c', 'Stable')];
    const current = [block('a', 'Alpha edited', 'heading_1'), block('c', 'Stable'), block('d', 'New block')];
    const entries = diffBlocks(current, snapshot);

    expect(entries.map((entry) => entry.kind)).toEqual(['changed', 'removed', 'unchanged', 'added']);
    const changed = entries[0];
    expect(changed.kind).toBe('changed');
    if (changed.kind === 'changed') {
      expect(changed.before.content).toBe('Alpha');
      expect(changed.after.content).toBe('Alpha edited');
      expect(changed.typeChanged).toBe(false);
      expect(changed.textDiff.some((part) => part.kind === 'insert' && part.value.includes('edited'))).toBe(true);
    }
    expect(blockDiffSummary(entries)).toEqual({ added: 1, removed: 1, changed: 1 });
  });

  it('flags type changes as changed even when text is equal', () => {
    const snapshot = [block('a', 'Same', 'paragraph')];
    const current = [block('a', 'Same', 'quote')];
    const entries = diffBlocks(current, snapshot);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'changed', typeChanged: true });
  });
});
