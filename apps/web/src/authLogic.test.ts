import { describe, expect, it } from 'vitest';
import { cleanCode, readAuthError } from './authLogic';

describe('readAuthError', () => {
  it('is empty when Google sign-in did not fail', () => {
    expect(readAuthError('')).toBe('');
    expect(readAuthError('?other=1')).toBe('');
  });

  it('explains known failures and never echoes unknown values', () => {
    expect(readAuthError('?authError=GOOGLE_CANCELLED')).toMatch(/cancelled/);
    expect(readAuthError('?authError=<b>call+me</b>')).toBe('Google sign-in did not work. Please try again.');
    expect(readAuthError('?authError=constructor')).toBe('Google sign-in did not work. Please try again.');
  });
});

describe('cleanCode', () => {
  it('keeps the first six digits', () => {
    expect(cleanCode(' 012 345 ')).toBe('012345');
    expect(cleanCode('12ab34567')).toBe('123456');
  });
});
