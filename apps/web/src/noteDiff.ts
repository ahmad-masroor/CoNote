import type { Block } from '@conote/contracts';

export type TextDiffKind = 'equal' | 'insert' | 'delete';

export interface TextDiffPart {
  kind: TextDiffKind;
  value: string;
}

export type BlockDiffEntry =
  | { kind: 'unchanged'; block: Block }
  | { kind: 'added'; block: Block }
  | { kind: 'removed'; block: Block }
  | {
      kind: 'changed';
      before: Block;
      after: Block;
      textDiff: TextDiffPart[];
      typeChanged: boolean;
    };

const MAX_LCS_CELLS = 200_000;

function tokenize(value: string): string[] {
  return value.match(/\s+|[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g) ?? [];
}

function coalesce(parts: TextDiffPart[]): TextDiffPart[] {
  const result: TextDiffPart[] = [];
  for (const part of parts) {
    if (!part.value) continue;
    const previous = result.at(-1);
    if (previous && previous.kind === part.kind) {
      previous.value += part.value;
    } else {
      result.push({ ...part });
    }
  }
  return result;
}

function prefixSuffixDiff(oldTokens: string[], newTokens: string[]): TextDiffPart[] {
  let prefix = 0;
  while (
    prefix < oldTokens.length &&
    prefix < newTokens.length &&
    oldTokens[prefix] === newTokens[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldTokens.length - prefix &&
    suffix < newTokens.length - prefix &&
    oldTokens[oldTokens.length - 1 - suffix] === newTokens[newTokens.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return coalesce([
    { kind: 'equal', value: oldTokens.slice(0, prefix).join('') },
    { kind: 'delete', value: oldTokens.slice(prefix, oldTokens.length - suffix).join('') },
    { kind: 'insert', value: newTokens.slice(prefix, newTokens.length - suffix).join('') },
    {
      kind: 'equal',
      value: oldTokens.slice(oldTokens.length - suffix).join('')
    }
  ]);
}

export function diffText(before: string, after: string): TextDiffPart[] {
  if (before === after) {
    return before ? [{ kind: 'equal', value: before }] : [];
  }

  const oldTokens = tokenize(before);
  const newTokens = tokenize(after);
  if (oldTokens.length * newTokens.length > MAX_LCS_CELLS) {
    return prefixSuffixDiff(oldTokens, newTokens);
  }

  const rows = oldTokens.length;
  const cols = newTokens.length;
  const lcs: Uint32Array[] = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      lcs[i][j] =
        oldTokens[i] === newTokens[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const parts: TextDiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (oldTokens[i] === newTokens[j]) {
      parts.push({ kind: 'equal', value: oldTokens[i] });
      i += 1;
      j += 1;
    } else if (lcs[i][j + 1] >= lcs[i + 1][j]) {
      parts.push({ kind: 'insert', value: newTokens[j] });
      j += 1;
    } else {
      parts.push({ kind: 'delete', value: oldTokens[i] });
      i += 1;
    }
  }
  while (i < rows) {
    parts.push({ kind: 'delete', value: oldTokens[i] });
    i += 1;
  }
  while (j < cols) {
    parts.push({ kind: 'insert', value: newTokens[j] });
    j += 1;
  }
  return coalesce(parts);
}

function propertiesSignature(block: Block): string {
  return JSON.stringify(block.properties ?? {});
}

export function diffBlocks(current: readonly Block[], snapshot: readonly Block[]): BlockDiffEntry[] {
  const currentById = new Map(current.map((block) => [block.id, block]));
  const snapshotIds = new Set(snapshot.map((block) => block.id));
  const entries: BlockDiffEntry[] = [];

  for (const oldBlock of snapshot) {
    const newBlock = currentById.get(oldBlock.id);
    if (!newBlock) {
      entries.push({ kind: 'removed', block: oldBlock });
      continue;
    }
    const typeChanged = oldBlock.type !== newBlock.type;
    const contentChanged = oldBlock.content !== newBlock.content;
    const propertiesChanged =
      propertiesSignature(oldBlock) !== propertiesSignature(newBlock);
    if (typeChanged || contentChanged || propertiesChanged) {
      entries.push({
        kind: 'changed',
        before: oldBlock,
        after: newBlock,
        typeChanged,
        textDiff: typeChanged
          ? [{ kind: 'delete', value: oldBlock.content }, { kind: 'insert', value: newBlock.content }]
          : diffText(oldBlock.content, newBlock.content)
      });
    } else {
      entries.push({ kind: 'unchanged', block: oldBlock });
    }
  }

  for (const newBlock of current) {
    if (!snapshotIds.has(newBlock.id)) {
      entries.push({ kind: 'added', block: newBlock });
    }
  }

  return entries;
}

export function blockDiffSummary(entries: readonly BlockDiffEntry[]): {
  added: number;
  removed: number;
  changed: number;
} {
  return entries.reduce(
    (summary, entry) => {
      if (entry.kind === 'added') summary.added += 1;
      else if (entry.kind === 'removed') summary.removed += 1;
      else if (entry.kind === 'changed') summary.changed += 1;
      return summary;
    },
    { added: 0, removed: 0, changed: 0 }
  );
}
