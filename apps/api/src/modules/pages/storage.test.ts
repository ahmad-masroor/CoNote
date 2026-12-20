import { it, expect } from 'vitest';
import { detectMime } from './storage.js';

it('checks signatures and rejects active markup, arbitrary binary and oversized payloads', () => {
  expect(detectMime(Buffer.from('hello'))).toBe('text/plain');
  expect(detectMime(Buffer.from('%PDF-1.5\n%%EOF'))).toBe('application/pdf');
  for (const data of [Buffer.from('<svg onload="alert(0)">'), Buffer.from([0, 255]), Buffer.alloc(5242881)]) {
    expect(() => detectMime(data)).toThrow();
  }
});
