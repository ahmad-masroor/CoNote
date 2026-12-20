import { describe, expect, it } from 'vitest';
import type { PageTreeNode } from '@conote/contracts';
import { findPageContext } from './pageContext';

const node = (id: string, title: string, children: PageTreeNode[] = []) => ({ id, title, children } as PageTreeNode);

describe('page breadcrumb context', () => {
  const tree = [node('root-a', 'First', [node('child-a', 'Child A'), node('child-b', 'Child B')]), node('root-b', 'Second')];

  it('returns ordered ancestors and siblings at the active depth', () => {
    expect(findPageContext(tree, 'child-b')).toEqual({
      trail: [{ id: 'root-a', title: 'First' }, { id: 'child-b', title: 'Child B' }],
      siblings: [{ id: 'child-a', title: 'Child A' }, { id: 'child-b', title: 'Child B' }]
    });
  });

  it('returns undefined for pages outside the current tree', () => {
    expect(findPageContext(tree, 'missing')).toBeUndefined();
  });
});
