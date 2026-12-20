import type { PageTreeNode } from '@conote/contracts';

export type PageContext = {
  trail: { id: string; title: string }[];
  siblings: { id: string; title: string }[];
};

export function findPageContext(
  nodes: PageTreeNode[],
  id: string,
  parents: { id: string; title: string }[] = []
): PageContext | undefined {
  for (const node of nodes) {
    const trail = [...parents, { id: node.id, title: node.title }];
    if (node.id === id) return { trail, siblings: nodes.map(({ id: pageId, title }) => ({ id: pageId, title })) };
    const nested = findPageContext(node.children ?? [], id, trail);
    if (nested) return nested;
  }
  return undefined;
}
