import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPageDisplayPreferences, writePageDisplayPreferences } from './pageDisplayPreferences';

const values = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value)
});

describe('page display preferences', () => {
  beforeEach(() => values.clear());

  it('defaults safely and persists per user and page', () => {
    expect(readPageDisplayPreferences('u1', 'p1')).toEqual({ fullWidth: false, font: 'sans' });
    writePageDisplayPreferences('u1', 'p1', { fullWidth: true, font: 'serif' });
    expect(readPageDisplayPreferences('u1', 'p1')).toEqual({ fullWidth: true, font: 'serif' });
    expect(readPageDisplayPreferences('u2', 'p1')).toEqual({ fullWidth: false, font: 'sans' });
  });

  it('rejects invalid saved values', () => {
    values.set('conote-page-display:u:p', JSON.stringify({ fullWidth: 'yes', font: 'invalid' }));
    expect(readPageDisplayPreferences('u', 'p')).toEqual({ fullWidth: false, font: 'sans' });
  });
});
