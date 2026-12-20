import { describe, expect, it } from 'vitest';
import { selectTurns, toggleSelectedIndex } from './importReview';

describe('chat import review selection', () => {
  const turns = ['first', 'second', 'third'];

  it('keeps every parsed turn selected by default and filters in conversation order', () => {
    expect(selectTurns(turns, null)).toEqual(turns);
    expect(selectTurns(turns, [2, 0])).toEqual(['first', 'third']);
  });

  it('toggles valid turn indexes and drops invalid indexes', () => {
    expect(toggleSelectedIndex([0, 2, 9], 2, 3)).toEqual([0]);
    expect(toggleSelectedIndex([0], 1, 3)).toEqual([0, 1]);
    expect(toggleSelectedIndex([0], -1, 3)).toEqual([0]);
  });
});
