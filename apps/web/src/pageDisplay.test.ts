import { describe, expect, it } from 'vitest';
import { safeWebImageUrl } from './pageDisplay';

describe('page cover URL safety', () => {
  it('accepts only absolute HTTP and HTTPS image URLs', () => {
    expect(safeWebImageUrl('https://example.test/cover.jpg')).toBe('https://example.test/cover.jpg');
    expect(safeWebImageUrl('http://example.test/cover.jpg')).toBe('http://example.test/cover.jpg');
    expect(safeWebImageUrl('javascript:alert(1)')).toBeNull();
    expect(safeWebImageUrl('//example.test/cover.jpg')).toBeNull();
    expect(safeWebImageUrl(null)).toBeNull();
  });
});
