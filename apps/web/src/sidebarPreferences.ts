export type SidebarPreferences = {
  collapsedPageIds: string[];
  favoritePageIds: string[];
  recentPageIds: string[];
};

const EMPTY: SidebarPreferences = { collapsedPageIds: [], favoritePageIds: [], recentPageIds: [] };
const keyFor = (userId: string, workspaceId: string) => `conote-sidebar:${userId}:${workspaceId}`;

function stringList(value: unknown, limit = 1000): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length <= 64))].slice(0, limit);
}

export function readSidebarPreferences(userId: string, workspaceId: string): SidebarPreferences {
  try {
    const raw = localStorage.getItem(keyFor(userId, workspaceId));
    if (!raw) return EMPTY;
    const saved = JSON.parse(raw) as Partial<SidebarPreferences>;
    return {
      collapsedPageIds: stringList(saved.collapsedPageIds),
      favoritePageIds: stringList(saved.favoritePageIds),
      recentPageIds: stringList(saved.recentPageIds, 8)
    };
  } catch {
    return EMPTY;
  }
}

export function writeSidebarPreferences(userId: string, workspaceId: string, value: SidebarPreferences): void {
  try { localStorage.setItem(keyFor(userId, workspaceId), JSON.stringify(value)); } catch { /* Keep current UI state when storage is blocked. */ }
}

export function toggleId(values: readonly string[], id: string): string[] {
  return values.includes(id) ? values.filter(value => value !== id) : [...values, id];
}

export function recordRecentPage(values: readonly string[], id: string, limit = 8): string[] {
  return [id, ...values.filter(value => value !== id)].slice(0, limit);
}
