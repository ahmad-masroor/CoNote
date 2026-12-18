import type { Block } from '@conote/contracts';

export function legacyEditable(block:Block) {
  return ['paragraph','heading_1','heading_2','heading_3','bullet_list','numbered_list','checklist','code_block','quote','divider','callout'].includes(block.type)
    && !block.properties?.inlineMarks?.length;
}

type BlockEdits = Partial<Pick<Block, 'type' | 'content' | 'properties'>>;

export type BlockDraft = {
  base: Block;
  pending: BlockEdits;
  sending?: BlockEdits;
  issue?: 'failed' | 'conflict' | 'deleted';
  message?: string;
};

export function blockWithDraft({ base, sending, pending }: BlockDraft): Block {
  return { ...base, ...sending, ...pending };
}

export function blockSaveStatus(drafts: ReadonlyMap<string, BlockDraft>): string {
  if (!drafts.size) return 'All block changes saved';
  const pending = [...drafts.values()];
  if (pending.some(draft => draft.issue)) return 'Unsaved block changes';
  return pending.some(draft => draft.sending) ? 'Saving blocks...' : 'Unsaved block changes';
}

export function createBlockDrafts(
  save: (id: string, body: BlockEdits & { expectedVersion: number }) => Promise<Block>,
  onConfirmed: (block: Block) => void,
  onChange: (drafts: ReadonlyMap<string, BlockDraft>) => void
) {
  const drafts = new Map<string, BlockDraft>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function update(id: string, draft?: BlockDraft) {
    if (draft) drafts.set(id, draft);
    else drafts.delete(id);
    onChange(new Map(drafts));
  }

  function cancelTimer(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }

  async function flush(id: string) {
    cancelTimer(id);
    const draft = drafts.get(id);
    if (!draft || draft.issue || draft.sending || !Object.keys(draft.pending).length) return;

    const sending = draft.pending;
    update(id, { ...draft, pending: {}, sending });
    let saved: Block;
    try {
      saved = await save(id, { ...sending, expectedVersion: draft.base.version });
    } catch (cause) {
      const current = drafts.get(id);
      if (current?.sending !== sending) return;
      const error = cause as { code?: string; message?: string; details?: { currentBlock?: Block } };
      const latest = error?.code === 'VERSION_CONFLICT' ? error.details?.currentBlock : undefined;
      if (latest) onConfirmed(latest);
      cancelTimer(id);
      update(id, {
        base: current.base,
        pending: { ...sending, ...current.pending },
        issue: error?.code === 'VERSION_CONFLICT' ? 'conflict' : error?.code === 'BLOCK_NOT_FOUND' ? 'deleted' : 'failed',
        message: error?.message
      });
      return;
    }

    const current = drafts.get(id);
    if (current?.sending !== sending) return;
    onConfirmed(saved);
    if (!Object.keys(current.pending).length) {
      update(id);
      return;
    }

    // Only our own acknowledgement can advance the base of queued edits without user input.
    update(id, { base: saved, pending: current.pending });
    if (!timers.has(id)) void flush(id);
  }

  return {
    edit(block: Block, edits: BlockEdits, delay = 0) {
      if (!legacyEditable(block)) return;
      const draft = drafts.get(block.id) ?? { base: block, pending: {} };
      update(block.id, { ...draft, pending: { ...draft.pending, ...edits } });
      if (draft.issue) return;
      cancelTimer(block.id);
      if (delay) timers.set(block.id, setTimeout(() => void flush(block.id), delay));
      else void flush(block.id);
    },
    flush,
    retry(id: string, latest?: Block) {
      if (latest && !legacyEditable(latest)) return;
      const draft = drafts.get(id);
      if (draft?.issue !== 'failed' && (draft?.issue !== 'conflict' || latest?.id !== id)) return;
      update(id, { base: latest ?? draft.base, pending: draft.pending });
      void flush(id);
    },
    deleted(id: string) {
      const draft = drafts.get(id);
      if (!draft) return;
      cancelTimer(id);
      update(id, { base: draft.base, pending: { ...draft.sending, ...draft.pending }, issue: 'deleted' });
    },
    discard(id: string) {
      cancelTimer(id);
      update(id);
    },
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      drafts.clear();
    }
  };
}
