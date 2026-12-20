import type { Block } from '@conote/contracts';
import { describe, expect, it } from 'vitest';
import { numberBlocks } from './BlockView';

const block = (id: string, type: string) => ({ id, type }) as unknown as Block;

describe('numberBlocks', () => {
  it('counts each run of numbered items from one', () => {
    const numbers = numberBlocks([
      block('a', 'numbered_list'), block('b', 'numbered_list'), block('c', 'paragraph'),
      block('d', 'numbered_list'), block('e', 'bullet_list')
    ]);
    expect([...numbers]).toEqual([['a', 1], ['b', 2], ['d', 1]]);
  });
});
