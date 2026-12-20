import type { Block, UserSummary } from '@conote/contracts';

export type OfflinePage = { id: string; workspaceId: string; title: string; savedAt: string; blocks: Pick<Block, 'id' | 'type' | 'content' | 'properties'>[] };
export type OfflineCopy = { user: UserSummary; pages: OfflinePage[] };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = 'conote-offline';
export const MAX_OFFLINE_PAGES = 10;
const MAX_PAGE_CHARS = 200_000;

export function readOfflineCopy(storage: Store = localStorage): OfflineCopy | null {
  try {
    const value = JSON.parse(storage.getItem(KEY) ?? 'null') as OfflineCopy | null;
    return value?.user?.id && Array.isArray(value.pages) ? value : null;
  } catch {
    return null;
  }
}

/** One account per device: saving for another user replaces the previous copy. */
export function saveOfflinePage(user: UserSummary, page: OfflinePage, storage: Store = localStorage): void {
  try {
    const previous = readOfflineCopy(storage);
    const others = previous?.user.id === user.id ? previous.pages.filter(item => item.id !== page.id) : [];
    const fits = JSON.stringify(page).length <= MAX_PAGE_CHARS;
    const pages = (fits ? [page, ...others] : others).slice(0, MAX_OFFLINE_PAGES);
    storage.setItem(KEY, JSON.stringify({ user, pages }));
  } catch {
    /* A full or blocked store only means no offline copy. */
  }
}

/** Drop copies when access ends: sign out, expired session, or removal from a workspace. */
export function clearOfflineCopy(workspaceId?: string, storage: Store = localStorage): void {
  try {
    const copy = readOfflineCopy(storage);
    if (!workspaceId || !copy) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify({ ...copy, pages: copy.pages.filter(page => page.workspaceId !== workspaceId) }));
  } catch {
    /* Storage is unavailable, so there is nothing cached to leak. */
  }
}
