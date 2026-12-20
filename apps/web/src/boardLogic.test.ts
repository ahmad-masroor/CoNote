import type { BoardCard, BoardLayout } from '@conote/contracts';
import { describe, expect, it } from 'vitest';
import {
  addSpace, filterCards, groupByPerson, initials, moveCard, pruneLayout, relativeTime, removeSpace,
  renameSpace, resolveSpaces, shiftSpace, UNSORTED
} from './boardLogic';

const card = (id: string, updatedAt: string, extra: Partial<BoardCard> = {}): BoardCard => ({
  id, title: `Page ${id}`, icon: null, snippet: '', parentTitle: null, blockCount: 1,
  createdAt: updatedAt, updatedAt, creator: { id: 'u1', name: 'Maya Chen' }, lastEditor: null, ...extra
});
const a = card('a'.repeat(24), '2026-12-03T00:00:00.000Z');
const b = card('b'.repeat(24), '2026-12-02T00:00:00.000Z');
const c = card('c'.repeat(24), '2026-12-01T00:00:00.000Z', { lastEditor: { id: 'u2', name: 'Leo Park' } });
const layout: BoardLayout = { sections: [
  { id: 'one', title: 'One', color: 'clay', pageIds: [b.id, 'f'.repeat(24)] },
  { id: 'two', title: 'Two', color: 'moss', pageIds: [] }
] };

describe('board layout', () => {
  it('places cards in their spaces, ignores missing pages and leaves the rest unsorted', () => {
    const { spaces, unsorted } = resolveSpaces(layout, [a, b, c]);
    expect(spaces.map(space => space.cards.map(item => item.id))).toEqual([[b.id], []]);
    expect(unsorted.map(item => item.id)).toEqual([a.id, c.id]);
  });

  it('moves a card between spaces at a position and unplaces it for Unsorted', () => {
    const pruned = pruneLayout(layout, [a, b, c]);
    expect(pruned.sections[0].pageIds).toEqual([b.id]);
    const moved = moveCard(pruned, a.id, 'one', 0);
    expect(moved.sections[0].pageIds).toEqual([a.id, b.id]);
    const again = moveCard(moved, a.id, 'two', 5);
    expect(again.sections.map(section => section.pageIds)).toEqual([[b.id], [a.id]]);
    expect(moveCard(again, a.id, UNSORTED, 0).sections.flatMap(section => section.pageIds)).toEqual([b.id]);
  });

  it('reorders within a space without duplicating the card', () => {
    const two = moveCard({ sections: [{ id: 's', title: 'S', color: 'sky', pageIds: [a.id, b.id, c.id] }] }, a.id, 's', 2);
    expect(two.sections[0].pageIds).toEqual([b.id, c.id, a.id]);
  });

  it('adds, renames, shifts and removes spaces', () => {
    let next = addSpace({ sections: [] }, '  Plans  ', 'x1');
    expect(next.sections[0]).toMatchObject({ id: 'x1', title: 'Plans', color: 'clay' });
    next = addSpace(next, '', 'x2');
    expect(next.sections[1]).toMatchObject({ title: 'New space', color: 'moss' });
    expect(renameSpace(next, 'x1', '   ')).toBe(next);
    expect(renameSpace(next, 'x1', 'Roadmap').sections[0].title).toBe('Roadmap');
    expect(shiftSpace(next, 'x2', -1).sections.map(section => section.id)).toEqual(['x2', 'x1']);
    expect(shiftSpace(next, 'x1', -1)).toBe(next);
    expect(removeSpace(next, 'x1').sections.map(section => section.id)).toEqual(['x2']);
  });

  it('stops adding spaces at the limit', () => {
    let full: BoardLayout = { sections: [] };
    for (let i = 0; i < 25; i++) full = addSpace(full, `S${i}`, `id${i}`);
    expect(full.sections).toHaveLength(20);
  });
});

describe('teammate view and helpers', () => {
  it('groups by last editor, falling back to the creator, most recently active first', () => {
    const groups = groupByPerson([a, b, c]);
    expect(groups.map(group => [group.person?.name, group.cards.length])).toEqual([['Maya Chen', 2], ['Leo Park', 1]]);
    expect(groupByPerson([card('d'.repeat(24), '2026-12-01T00:00:00.000Z', { creator: null })])[0].person).toBeNull();
  });

  it('filters by title, preview and parent', () => {
    const rich = card('e'.repeat(24), '2026-12-01T00:00:00.000Z', { snippet: 'Roll out to ten percent', parentTitle: 'Launch' });
    expect(filterCards([a, rich], 'ROLL').map(item => item.id)).toEqual([rich.id]);
    expect(filterCards([a, rich], 'launch').map(item => item.id)).toEqual([rich.id]);
    expect(filterCards([a, rich], ' ')).toHaveLength(2);
  });

  it('formats time and initials', () => {
    const now = Date.parse('2026-12-10T12:00:00.000Z');
    expect(relativeTime('2026-12-10T11:59:40.000Z', now)).toBe('just now');
    expect(relativeTime('2026-12-10T11:30:00.000Z', now)).toBe('30 min ago');
    expect(relativeTime('2026-12-10T09:00:00.000Z', now)).toBe('3 h ago');
    expect(relativeTime('2026-12-07T12:00:00.000Z', now)).toBe('3 d ago');
    expect(initials('Maya Chen')).toBe('MC');
    expect(initials('Cher')).toBe('C');
  });
});
