import { describe, expect, it } from 'vitest';
import { recordRecentPage, toggleId } from './sidebarPreferences';

describe('sidebar preference helpers', () => {
  it('toggles favorite and collapsed identifiers without duplicates', () => {
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
  });

  it('moves visited pages to the front and bounds recent history', () => {
    expect(recordRecentPage(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(recordRecentPage(['a', 'b'], 'c', 2)).toEqual(['c', 'a']);
  });
});
