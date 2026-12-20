import type { SidebarPreferences, SidebarPreferencesResponse } from '@conote/contracts';

type Key = keyof SidebarPreferences;
type Change = { key: Key; apply: (values: string[]) => string[] };

export type SidebarSyncDeps = {
  load: () => Promise<SidebarPreferencesResponse>;
  save: (updates: Partial<SidebarPreferences>) => Promise<unknown>;
  cache: { read: () => SidebarPreferences; write: (value: SidebarPreferences) => void };
  onChange: (value: SidebarPreferences) => void;
  onError: (error: Error) => void;
  delay?: number;
};

/**
 * Sync for one user in one workspace. Create a new instance per workspace and
 * dispose the old one, which flushes its pending writes to its own workspace.
 */
export function createSidebarSync({ load, save, cache, onChange, onError, delay = 250 }: SidebarSyncDeps) {
  let state = cache.read();
  let loaded = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = Promise.resolve();
  const early: Change[] = [];
  const dirty = new Set<Key>();

  const publish = () => {
    cache.write(state);
    if (!disposed) onChange(state);
  };

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    // Before the server copy arrives, a write could replace it with stale cache.
    if (!loaded || !dirty.size) return writes;
    const keys = [...dirty];
    dirty.clear();
    const updates: Partial<SidebarPreferences> = {};
    for (const key of keys) updates[key] = state[key];
    writes = writes.then(async () => {
      try {
        await save(updates);
      } catch (error) {
        keys.forEach(key => dirty.add(key));
        onError(error as Error);
      }
    });
    return writes;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };

  const ready = load().then(
    ({ initialized, ...server }) => {
      if (initialized) {
        state = server;
        // Replay edits made while loading on top of the server copy.
        for (const { key, apply } of early) state = { ...state, [key]: apply(state[key]) };
      } else {
        // First sync for this user and workspace: upload what this device already has.
        for (const key of Object.keys(state) as Key[]) if (state[key].length) dirty.add(key);
      }
      early.length = 0;
      loaded = true;
      publish();
      return flush();
    },
    () => undefined // Offline or unavailable: keep working from the cache.
  );

  return {
    ready,
    current: () => state,
    update(key: Key, apply: Change['apply']) {
      state = { ...state, [key]: apply(state[key]) };
      dirty.add(key);
      if (!loaded) early.push({ key, apply });
      publish();
      schedule();
    },
    dispose() {
      disposed = true;
      return loaded ? flush() : ready.then(flush);
    }
  };
}
