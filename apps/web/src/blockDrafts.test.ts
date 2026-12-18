import type { Block } from '@conote/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blockSaveStatus, blockWithDraft, createBlockDrafts, type BlockDraft } from './blockDrafts';

const first: Block = {
  id: 'one', pageId: 'page', workspaceId: 'workspace', orderKey: 'a0', version: 1,
  type: 'paragraph', content: 'Original', properties: {},
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', createdBy: 'user', updatedBy: 'user'
};
const second = { ...first, id: 'two', orderKey: 'a1' };

function setup() {
  vi.useFakeTimers();
  let drafts: ReadonlyMap<string, BlockDraft> = new Map();
  const save = vi.fn<Parameters<typeof createBlockDrafts>[0]>();
  const confirmed = vi.fn();
  const queue = createBlockDrafts(save, confirmed, next => { drafts = next; });
  return { queue, save, confirmed, get drafts() { return drafts; } };
}

afterEach(() => vi.useRealTimers());

describe('block drafts', () => {
  it('waits for every block, including an edit still in the debounce window', async () => {
    const state = setup();
    let finishSecond: (block: Block) => void;
    state.save.mockResolvedValueOnce({ ...first, version: 2, content: 'First edit' });
    state.save.mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }));

    state.queue.edit(first, { content: 'First edit' });
    state.queue.edit(second, { content: 'Second edit' }, 500);
    await vi.advanceTimersByTimeAsync(0);
    expect(blockSaveStatus(state.drafts)).toBe('Unsaved block changes');
    expect(state.save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(blockSaveStatus(state.drafts)).toBe('Saving blocks...');
    finishSecond({ ...second, version: 2, content: 'Second edit' });
    await vi.advanceTimersByTimeAsync(0);
    expect(blockSaveStatus(state.drafts)).toBe('All block changes saved');
  });

  it('saves newer edits after the in-flight acknowledgement without clearing the draft early', async () => {
    const state = setup();
    let finishFirst: (block: Block) => void;
    state.save.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }));
    state.save.mockResolvedValueOnce({ ...first, version: 3, content: 'Newest' });

    state.queue.edit(first, { content: 'Earlier' });
    state.queue.edit(first, { content: 'Newest' });
    expect(blockWithDraft(state.drafts.get(first.id)).content).toBe('Newest');
    expect(state.save).toHaveBeenCalledTimes(1);
    finishFirst({ ...first, version: 2, content: 'Earlier' });
    await vi.advanceTimersByTimeAsync(0);
    expect(state.save).toHaveBeenNthCalledWith(2, first.id, { content: 'Newest', expectedVersion: 2 });
    expect(state.drafts.size).toBe(0);
  });

  it('retains the local draft on a conflict and only reapplies after an explicit choice', async () => {
    const state = setup();
    const remote = { ...first, version: 2, content: 'Collaborator edit' };
    state.save.mockRejectedValueOnce({ code: 'VERSION_CONFLICT', details: { currentBlock: remote } });
    state.save.mockResolvedValueOnce({ ...remote, version: 3, content: 'My revised edit' });

    state.queue.edit(first, { content: 'Mine' }, 500);
    state.queue.edit(remote, { content: 'My revised edit' }, 500);
    await vi.advanceTimersByTimeAsync(500);
    expect(state.save).toHaveBeenCalledTimes(1);
    expect(state.save).toHaveBeenCalledWith(first.id, { content: 'My revised edit', expectedVersion: 1 });
    expect(state.confirmed).toHaveBeenCalledWith(remote);
    expect(state.drafts.get(first.id)?.issue).toBe('conflict');
    expect(blockWithDraft(state.drafts.get(first.id)).content).toBe('My revised edit');

    state.queue.retry(first.id, remote);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.save).toHaveBeenNthCalledWith(2, first.id, { content: 'My revised edit', expectedVersion: 2 });
    expect(state.drafts.size).toBe(0);
  });

  it('preserves text after a network failure and retries against the original version', async () => {
    const state = setup();
    state.save.mockRejectedValueOnce(new Error('Network unavailable'));
    state.save.mockResolvedValueOnce({ ...first, version: 2, content: 'Draft' });
    state.queue.edit(first, { content: 'Draft' });
    await vi.advanceTimersByTimeAsync(0);
    expect(state.drafts.get(first.id)).toMatchObject({ issue: 'failed', pending: { content: 'Draft' } });
    state.queue.retry(first.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.save).toHaveBeenNthCalledWith(2, first.id, { content: 'Draft', expectedVersion: 1 });
    expect(state.drafts.size).toBe(0);
  });

  it('keeps a deleted block draft available without writing it back', async () => {
    const state = setup();
    state.queue.edit(first, { content: 'Keep for copying' }, 500);
    state.queue.deleted(first.id);
    await vi.advanceTimersByTimeAsync(500);
    expect(state.save).not.toHaveBeenCalled();
    expect(state.drafts.get(first.id)?.issue).toBe('deleted');
    expect(blockWithDraft(state.drafts.get(first.id)).content).toBe('Keep for copying');
    state.queue.discard(first.id);
    expect(state.drafts.size).toBe(0);
  });

  it('cancels queued edits when the page is left and ignores late acknowledgements', async () => {
    const state = setup();
    state.save.mockResolvedValueOnce({ ...first, version: 2 });
    state.queue.edit(first, { content: 'Already sent' });
    state.queue.edit(second, { content: 'Not sent' }, 500);
    state.queue.dispose();
    await vi.advanceTimersByTimeAsync(500);
    expect(state.save).toHaveBeenCalledTimes(1);
    expect(state.confirmed).not.toHaveBeenCalled();
  });
});

it('never queues legacy edits to unsupported blocks',()=>{
 const state=setup();
 for(const type of ['toggle','table','image','file','bookmark','embed','equation','columns','page_link','toc','database_view'] as const){
   const block={...first,type,properties:{children:['keep this']}};
   state.queue.edit(block,{type:'paragraph',content:''});
   expect(block.properties.children).toEqual(['keep this']);
 }
 expect(state.save).not.toHaveBeenCalled();
 expect(state.drafts.size).toBe(0);
});
