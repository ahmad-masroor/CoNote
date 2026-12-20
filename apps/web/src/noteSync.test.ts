import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PageBlockBatch, PageBlockBatchResult } from '@conote/contracts';
import { noteEdits, type SavedNoteBlock } from './noteChanges';
import type { NoteBlock } from './noteDocument';
import { createNoteSync, type NoteSaveState } from './noteSync';

const row = (id: string, content: string, version = 1): SavedNoteBlock => ({ id, content, version, type: 'paragraph', properties: {} });
const response = (id: string, version: number): PageBlockBatchResult => ({ changes: [{ id, version, deleted: false }] });
const a = row('a', 'First'), b = row('b', 'Second');

function setup() {
  const write = vi.fn<(batch: PageBlockBatch) => Promise<PageBlockBatchResult>>();
  const load = vi.fn<() => Promise<SavedNoteBlock[]>>().mockResolvedValue([a, b]);
  let doc: NoteBlock[] = [a, b];
  let phase: NoteSaveState['phase'] = 'saved';
  let message: string | undefined;
  const render = vi.fn((next: NoteBlock[]) => { doc = next; });
  const sync = createNoteSync([a, b], { read: () => doc, render, load, write,
    canWrite: () => true, composing: () => false, onState: state => { phase = state.phase; message = state.message; },
    onRefreshError: vi.fn(), onAccessLost: vi.fn() });
  return { sync, write, load, render, get phase() { return phase; }, get message() { return message; }, get doc() { return doc; },
    change: (next: NoteBlock[]) => { doc = next; sync.changed(); } };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('deletes removed rows and restores a local tombstone with an active anchor in one batch', () => {
  const restored = row('c', 'Restored');
  const edits = noteEdits([a, b], [b, restored], new Map([['c', 4]]));
  expect(edits).toEqual([
    { kind: 'delete', id: 'a', expectedVersion: 1 },
    { kind: 'restore', id: 'c', type: 'paragraph', content: 'Restored', properties: {}, afterBlockId: 'b', expectedVersion: 4 }
  ]);
});

it('retries an unacknowledged batch unchanged, then writes newer input at the acknowledged version', async () => {
  const test = setup();
  test.write.mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce(response('a', 2)).mockResolvedValueOnce(response('a', 3));
  test.change([row('a', 'Draft'), b]);
  await vi.advanceTimersByTimeAsync(500);
  expect(test.phase).toBe('failed');
  test.change([row('a', 'Newer'), b]);
  test.sync.retry();
  await vi.advanceTimersByTimeAsync(500);
  expect(test.write.mock.calls[1][0]).toEqual(test.write.mock.calls[0][0]);
  expect(test.write.mock.calls[2][0].edits[0]).toMatchObject({ content: 'Newer', expectedVersion: 2 });
  expect(test.render).not.toHaveBeenCalled();
  expect(test.phase).toBe('saved');
});

it('reapplies only locally edited blocks after a conflict while keeping remote edits and insertions', async () => {
  const test = setup();
  test.write.mockRejectedValueOnce(Object.assign(new Error('Version conflict'), { status: 409 })).mockResolvedValueOnce(response('a', 3));
  test.load.mockResolvedValueOnce([row('a', 'Remote first', 2), row('b', 'Remote second', 2), row('c', 'Remote insertion')]);
  test.change([row('a', 'Local draft'), b]);
  await vi.advanceTimersByTimeAsync(500);
  expect(test.phase).toBe('conflict');
  expect(test.doc.map(block => block.content)).toEqual(['Local draft', 'Second']);
  await test.sync.resolve(true);
  expect(test.doc.map(block => block.content)).toEqual(['Local draft', 'Remote second', 'Remote insertion']);
  expect(test.write.mock.calls[1][0].edits).toEqual([
    { kind: 'update', id: 'a', type: 'paragraph', content: 'Local draft', properties: {}, expectedVersion: 2 }
  ]);
});

it('does not apply a refresh response over typing that started while it was in flight', async () => {
  const test = setup();
  let finish: (rows: SavedNoteBlock[]) => void;
  test.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  test.sync.refresh();
  await vi.advanceTimersByTimeAsync(120);
  test.change([row('a', 'Typing'), b]);
  finish([row('a', 'Remote first', 2), b]);
  await vi.advanceTimersByTimeAsync(0);
  expect(test.render).not.toHaveBeenCalled();
  expect(test.doc[0].content).toBe('Typing');
  test.sync.dispose();
});

it('explains a failed save as offline when the request itself fails', async () => {
  const test = setup();
  test.write.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  test.change([row('a', 'Draft'), b]);
  await vi.advanceTimersByTimeAsync(500);
  expect(test.phase).toBe('failed');
  expect(test.message).toMatch(/offline/i);
});
