import type { Block } from '@conote/contracts';
import { describe, expect, it } from 'vitest';
import { createPageBlocks } from './pageBlocks';

const block: Block = {
  id: 'block', pageId: 'page', workspaceId: 'workspace', version: 1, content: 'original',
  orderKey: 'a0', type: 'paragraph', properties: {}, createdBy: 'editor', updatedBy: 'editor',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z'
};

describe('page block resync', () => {
  it('keeps a live update that arrived while a stale snapshot was in flight', () => {
    const page = createPageBlocks(block.pageId, block.workspaceId);
    const requestedAt = page.revision;
    const edited = { ...block, version: 2, content: 'edit' };
    page.apply(edited);
    page.reconcile([block], requestedAt);
    expect(page.list()).toEqual([edited]);
  });

  it('keeps live inserts while removing earlier blocks absent from a fresh snapshot', () => {
    const page = createPageBlocks(block.pageId, block.workspaceId);
    page.apply(block);
    const requestedAt = page.revision;
    const inserted = { ...block, id: 'new-block' };
    page.apply(inserted);
    expect(page.reconcile([], requestedAt)).toEqual([block.id]);
    expect(page.list()).toEqual([inserted]);
  });

  it('does not resurrect a deleted block from an old HTTP response', () => {
    const page = createPageBlocks(block.pageId, block.workspaceId);
    const requestedAt = page.revision;
    page.apply({ ...block, version: 2 }, true);
    page.reconcile([block], requestedAt);
    expect(page.apply(block)).toBe(false);
    expect(page.list()).toEqual([]);
    expect(page.apply({ ...block, version: 3 })).toBe(true);
  });

  it('ignores blocks from another page or workspace', () => {
    const page = createPageBlocks(block.pageId, block.workspaceId);
    expect(page.apply({ ...block, pageId: 'other' })).toBe(false);
    page.reconcile([{ ...block, workspaceId: 'other' }], page.revision);
    expect(page.list()).toEqual([]);
  });
});
