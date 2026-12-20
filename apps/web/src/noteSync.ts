import type { PageBlockBatch, PageBlockBatchResult } from '@conote/contracts';
import { acknowledgeNote, noteEdits, reapplyNote, type SavedNoteBlock } from './noteChanges';
import type { NoteBlock } from './noteDocument';

export type NoteSaveState = {
  phase: 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict' | 'resolving';
  message?: string;
};

export function noteAccessError(error: { status?: number; code?: string } | null): boolean {
  return [401, 403, 404].includes(error?.status) || error?.code === 'WORKSPACE_ARCHIVED' || error?.code === 'PAGE_DELETED';
}

export function createNoteSync(initial: SavedNoteBlock[], options: {
  read: () => NoteBlock[];
  render: (blocks: NoteBlock[], resetHistory?: boolean) => void;
  load: () => Promise<SavedNoteBlock[]>;
  write: (batch: PageBlockBatch) => Promise<PageBlockBatchResult>;
  canWrite: () => boolean;
  composing: () => boolean;
  onState: (state: NoteSaveState) => void;
  onRefreshError: (message: string) => void;
  onAccessLost: (message: string) => void;
}) {
  let saved = initial, state: NoteSaveState = { phase: 'saved' };
  let active = true, revision = 0, readEpoch = 0, needsRefresh = false;
  let saveTimer: ReturnType<typeof setTimeout>, refreshTimer: ReturnType<typeof setTimeout>;
  let attempt: { batch: PageBlockBatch; blocks: NoteBlock[]; revision: number };
  const removed = new Map<string, number>();

  function publish(phase: NoteSaveState['phase'], message?: string) {
    state = { phase, message };
    options.onState(state);
  }

  function dispose() {
    active = false;
    clearTimeout(saveTimer);
    clearTimeout(refreshTimer);
  }

  function accessLost(error: Error & { status?: number; code?: string }) {
    if (!noteAccessError(error)) return false;
    dispose();
    options.onAccessLost(error.message);
    return true;
  }

  function requestRefresh() {
    if (!active) return;
    needsRefresh = true;
    clearTimeout(refreshTimer);
    if (state.phase === 'saved') refreshTimer = setTimeout(refresh, 120);
  }

  async function refresh() {
    if (!active || state.phase !== 'saved') return;
    if (options.composing()) { requestRefresh(); return; }
    const epoch = ++readEpoch;
    needsRefresh = false;
    try {
      const latest = await options.load();
      if (!active || epoch !== readEpoch) return;
      if (state.phase !== 'saved' || options.composing()) { requestRefresh(); return; }
      saved = latest;
      options.render(saved);
      options.onRefreshError('');
    } catch (error) {
      if (active && epoch === readEpoch && !accessLost(error)) options.onRefreshError(error.message || 'Could not refresh the note.');
    }
  }

  function schedule(delay = 500) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void flush(), delay);
  }

  async function flush() {
    if (!active || !options.canWrite() || state.phase !== 'unsaved') return;
    if (options.composing()) { schedule(120); return; }
    if (!attempt) {
      const blocks = options.read();
      const edits = noteEdits(saved, blocks, removed);
      if (!edits.length) { publish('saved'); if (needsRefresh) requestRefresh(); return; }
      attempt = { batch: { batchId: crypto.randomUUID(), edits }, blocks, revision };
    }
    const sent = attempt;
    ++readEpoch;
    publish('saving');
    try {
      const receipt = await options.write(sent.batch);
      if (!active) return;
      saved = acknowledgeNote(saved, sent.blocks, receipt, removed);
      attempt = undefined;
      if (revision === sent.revision) {
        publish('saved');
        if (needsRefresh) requestRefresh();
      } else {
        publish('unsaved');
        schedule();
      }
    } catch (error) {
      if (!active || accessLost(error)) return;
      if (error.status === 409) {
        attempt = undefined;
        publish('conflict', 'This note changed elsewhere. None of this batch was applied; your draft is still here.');
      } else {
        // An interrupted connection may have lost only the response. Keep its batch ID for retry.
        if (error.status === 400 || error.status === 413) attempt = undefined;
        const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || (error instanceof TypeError && !(error as { status?: number }).status);
        publish('failed', offline
          ? 'You appear to be offline. Your changes are kept here and will save when the connection returns.'
          : error.message || 'Could not save.');
      }
    }
  }

  async function resolve(reapply: boolean) {
    if (!active || !['failed', 'conflict'].includes(state.phase) || options.composing()) return;
    const previous = state;
    ++readEpoch;
    publish('resolving');
    try {
      const latest = await options.load();
      if (!active) return;
      if (options.composing()) { publish(previous.phase, previous.message); return; }
      const blocks = reapply ? reapplyNote(saved, options.read(), latest, removed) : latest;
      options.render(blocks, true);
      saved = latest;
      attempt = undefined;
      if (reapply) { publish('unsaved'); void flush(); }
      else { publish('saved'); if (needsRefresh) requestRefresh(); }
    } catch (error) {
      if (active && !accessLost(error)) publish(previous.phase, error.message || previous.message);
    }
  }

  return {
    changed() {
      if (!active) return;
      revision++;
      if (state.phase === 'failed' && !attempt) publish('unsaved');
      if (state.phase !== 'saved' && state.phase !== 'unsaved') return;
      needsRefresh = true;
      publish('unsaved');
      schedule();
    },
    refresh: requestRefresh,
    retry() {
      if (state.phase !== 'failed') return;
      publish('unsaved');
      void flush();
    },
    resolve,
    dispose
  };
}
