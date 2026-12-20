import { describe, expect, it } from 'vitest';
import { clearOfflineCopy, MAX_OFFLINE_PAGES, readOfflineCopy, saveOfflinePage, type OfflinePage } from './offlineCache';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}
const user = (id: string) => ({ id, email: `${id}@example.com`, fullName: id, avatarUrl: null, color: '#000000' });
const page = (id: string, workspaceId = 'w'): OfflinePage => ({ id, workspaceId, title: id, savedAt: '2026-01-01T00:00:00.000Z', blocks: [] });

describe('offline page cache', () => {
  it('keeps only the most recent pages, newest first', () => {
    const store = memory();
    for (let i = 0; i <= MAX_OFFLINE_PAGES; i++) saveOfflinePage(user('a'), page(`p${i}`), store);
    const pages = readOfflineCopy(store)!.pages;
    expect(pages).toHaveLength(MAX_OFFLINE_PAGES);
    expect(pages[0].id).toBe(`p${MAX_OFFLINE_PAGES}`);
  });

  it('never keeps one account’s pages after another signs in', () => {
    const store = memory();
    saveOfflinePage(user('a'), page('secret'), store);
    saveOfflinePage(user('b'), page('mine'), store);
    expect(readOfflineCopy(store)!.pages.map(item => item.id)).toEqual(['mine']);
  });

  it('drops a workspace on removal and everything on sign out', () => {
    const store = memory();
    saveOfflinePage(user('a'), page('one', 'w1'), store);
    saveOfflinePage(user('a'), page('two', 'w2'), store);
    clearOfflineCopy('w1', store);
    expect(readOfflineCopy(store)!.pages.map(item => item.id)).toEqual(['two']);
    clearOfflineCopy(undefined, store);
    expect(readOfflineCopy(store)).toBeNull();
  });
});
