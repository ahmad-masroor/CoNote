export type PageDisplayPreferences = { fullWidth: boolean; font: 'sans' | 'serif' };
export const DEFAULT_PAGE_DISPLAY: PageDisplayPreferences = { fullWidth: false, font: 'sans' };
const storageKey = (userId: string, pageId: string) => `conote-page-display:${userId}:${pageId}`;

export function readPageDisplayPreferences(userId: string, pageId: string): PageDisplayPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(userId, pageId)) ?? 'null') as Partial<PageDisplayPreferences> | null;
    return { fullWidth: value?.fullWidth === true, font: value?.font === 'serif' ? 'serif' : 'sans' };
  } catch { return DEFAULT_PAGE_DISPLAY; }
}

export function writePageDisplayPreferences(userId: string, pageId: string, preferences: PageDisplayPreferences): void {
  try { localStorage.setItem(storageKey(userId, pageId), JSON.stringify(preferences)); } catch { /* Keep the current in-memory display if storage is unavailable. */ }
}
