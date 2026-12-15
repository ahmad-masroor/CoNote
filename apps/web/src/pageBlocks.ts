import type { Block } from '@conote/contracts';

export function createPageBlocks(pageId: string, workspaceId: string) {
  const records = new Map<string, { block: Block; removed: boolean; revision: number }>();
  let revision = 0;
  const belongs = (block: Block) => block.pageId === pageId && block.workspaceId === workspaceId;

  function apply(block: Block, removed = false): boolean {
    if (!belongs(block)) return false;
    const known = records.get(block.id);
    if (known && (known.block.version > block.version || (known.removed && known.block.version === block.version))) return false;
    records.set(block.id, { block, removed, revision: ++revision });
    return true;
  }

  return {
    apply,
    get revision() { return revision; },
    list() { return [...records.values()].filter(record => !record.removed).map(record => record.block); },
    reconcile(snapshot: Block[], requestedAt: number) {
      const received = new Set<string>();
      for (const block of snapshot) {
        if (!belongs(block)) continue;
        received.add(block.id);
        const known = records.get(block.id);
        if (known && known.revision > requestedAt && known.block.version >= block.version) continue;
        apply(block);
      }
      const removed: string[] = [];
      for (const [id, known] of records) {
        // A missing block is a deletion only if it wasn't updated after this fetch started.
        if (!known.removed && known.revision <= requestedAt && !received.has(id)) {
          apply(known.block, true);
          removed.push(id);
        }
      }
      return removed;
    }
  };
}
