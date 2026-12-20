import { describe, expect, it } from 'vitest';
import { filterCommandItems } from './commandPalette';

const commands = [
  { id: 'new-page', label: 'New page', keywords: 'create note' },
  { id: 'trash', label: 'Open trash', keywords: 'deleted restore' },
  { id: 'invite', label: 'Invite member', keywords: 'teammate access' }
];

describe('command palette matching', () => {
  it('returns all actions for an empty query and narrows by label or keyword', () => {
    expect(filterCommandItems(commands, '')).toEqual(commands);
    expect(filterCommandItems(commands, 'member')).toEqual([commands[2]]);
    expect(filterCommandItems(commands, 'create page')).toEqual([commands[0]]);
    expect(filterCommandItems(commands, 'unknown')).toEqual([]);
  });
});
