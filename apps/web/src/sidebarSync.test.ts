import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SidebarPreferences, SidebarPreferencesResponse } from '@conote/contracts';
import { createSidebarSync } from './sidebarSync';
import { toggleId } from './sidebarPreferences';

const empty: SidebarPreferences = { collapsedPageIds: [], favoritePageIds: [], recentPageIds: [] };

function setup(server: Partial<SidebarPreferencesResponse>, cached: Partial<SidebarPreferences> = {}) {
  let resolve!: (value: SidebarPreferencesResponse) => void;
  let stored = { ...empty, ...cached };
  const save = vi.fn(async (_updates: Partial<SidebarPreferences>) => {});
  const onError = vi.fn();
  const sync = createSidebarSync({
    load: () => new Promise(done => { resolve = done; }),
    save, onError,
    cache: { read: () => stored, write: value => { stored = value; } },
    onChange: () => {}
  });
  const arrive = async () => { resolve({ ...empty, initialized: true, ...server }); await sync.ready; };
  return { sync, save, onError, arrive, stored: () => stored };
}

describe('sidebar preference sync', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps an intentionally empty server copy instead of re-uploading the cache', async () => {
    const { arrive, save, stored } = setup({ initialized: true }, { favoritePageIds: ['old'] });
    await arrive();
    expect(stored().favoritePageIds).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('uploads the cache once when the server has never been written', async () => {
    const { arrive, save } = setup({ initialized: false }, { favoritePageIds: ['a'] });
    await arrive();
    expect(save.mock.calls).toEqual([[{ favoritePageIds: ['a'] }]]);
  });

  it('sends every change made inside one debounce window', async () => {
    const { sync, arrive, save } = setup({});
    await arrive();
    sync.update('favoritePageIds', ids => toggleId(ids, 'a'));
    sync.update('collapsedPageIds', ids => toggleId(ids, 'b'));
    await vi.advanceTimersByTimeAsync(300);
    expect(save.mock.calls).toEqual([[{ favoritePageIds: ['a'], collapsedPageIds: ['b'] }]]);
  });

  it('replays edits made during a slow load on top of the server copy', async () => {
    const { sync, arrive, save, stored } = setup({ favoritePageIds: ['server'] });
    sync.update('favoritePageIds', ids => toggleId(ids, 'local'));
    await vi.advanceTimersByTimeAsync(300);
    expect(save).not.toHaveBeenCalled();
    await arrive();
    expect(stored().favoritePageIds).toEqual(['server', 'local']);
    expect(save.mock.calls).toEqual([[{ favoritePageIds: ['server', 'local'] }]]);
  });

  it('flushes pending changes when disposed for a workspace switch', async () => {
    const { sync, arrive, save } = setup({});
    await arrive();
    sync.update('favoritePageIds', ids => toggleId(ids, 'a'));
    await sync.dispose();
    expect(save).toHaveBeenCalledWith({ favoritePageIds: ['a'] });
  });

  it('reports a failed write and retries it with the next change', async () => {
    const { sync, arrive, save, onError } = setup({});
    await arrive();
    save.mockRejectedValueOnce(new Error('offline'));
    sync.update('favoritePageIds', ids => toggleId(ids, 'a'));
    await vi.advanceTimersByTimeAsync(300);
    expect(onError).toHaveBeenCalledOnce();
    sync.update('collapsedPageIds', ids => toggleId(ids, 'b'));
    await vi.advanceTimersByTimeAsync(300);
    expect(save).toHaveBeenLastCalledWith({ favoritePageIds: ['a'], collapsedPageIds: ['b'] });
  });
});
