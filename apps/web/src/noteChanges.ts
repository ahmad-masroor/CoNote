import type { Block, PageBlockBatchResult, PageBlockEdit } from '@conote/contracts';
import type { NoteBlock } from './noteDocument';

export type SavedNoteBlock = NoteBlock & Pick<Block, 'version'>;

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

export function sameNoteBlock(a: NoteBlock, b: NoteBlock): boolean {
  return a.type === b.type && a.content === b.content && canonical(a.properties) === canonical(b.properties);
}

export function noteEdits(saved: SavedNoteBlock[], draft: NoteBlock[], removed: ReadonlyMap<string, number>): PageBlockEdit[] {
  const active = new Set(draft.map(row => row.id));
  const known = new Map(saved.map(row => [row.id, row]));
  const order = saved.filter(row => active.has(row.id)).map(row => row.id);
  const edits: PageBlockEdit[] = saved.filter(row => !active.has(row.id))
    .map(row => ({ kind: 'delete', id: row.id, expectedVersion: row.version }));

  for (const [index, row] of draft.entries()) {
    const { id, type, content, properties } = row;
    const before = known.get(id);
    const afterBlockId = draft[index - 1]?.id ?? null;
    const at = order.indexOf(id, index);
    if (at !== index) {
      if (at !== -1) order.splice(at, 1);
      order.splice(index, 0, id);
    }
    if (!before) {
      const version = removed.get(id);
      edits.push(version === undefined
        ? { kind: 'insert', id, type, content, properties, afterBlockId }
        : { kind: 'restore', id, type, content, properties, afterBlockId, expectedVersion: version });
    } else if (at !== index || !sameNoteBlock(before, row)) {
      edits.push({ kind: 'update', id, type, content, properties, expectedVersion: before.version,
        ...(at !== index && { afterBlockId }) });
    }
  }
  return edits;
}

export function acknowledgeNote(saved: SavedNoteBlock[], sent: NoteBlock[], { changes }: PageBlockBatchResult, removed: Map<string, number>): SavedNoteBlock[] {
  const versions = new Map(saved.map(row => [row.id, row.version]));
  for (const { id, version, deleted } of changes) {
    if (deleted) removed.set(id, version);
    else { removed.delete(id); versions.set(id, version); }
  }
  return sent.map(row => ({ ...row, version: versions.get(row.id)! }));
}

export function reapplyNote(saved: SavedNoteBlock[], draft: NoteBlock[], current: SavedNoteBlock[], removed: ReadonlyMap<string, number>): NoteBlock[] {
  const edits = new Map(noteEdits(saved, draft, removed).map(edit => [edit.id, edit]));
  const present = new Set(current.map(row => row.id));
  const result: NoteBlock[] = current.filter(row => edits.get(row.id)?.kind !== 'delete');

  let previous: string | null = null;
  for (const row of draft) {
    const edit = edits.get(row.id);
    if (edit && edit.kind !== 'delete') {
      const at = result.findIndex(item => item.id === row.id);
      if ((edit.kind === 'update' && !present.has(row.id)) || (edit.kind !== 'update' && present.has(row.id))) {
        throw new Error('A block was added or removed elsewhere. Copy your draft before using the saved version.');
      }
      if (at !== -1 && edit.kind === 'update' && edit.afterBlockId === undefined) {
        result[at] = row;
      } else {
        if (at !== -1) result.splice(at, 1);
        result.splice(result.findIndex(item => item.id === previous) + 1, 0, row);
      }
    }
    if (present.has(row.id) || edit) previous = row.id;
  }
  return result;
}
