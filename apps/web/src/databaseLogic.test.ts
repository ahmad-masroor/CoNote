import { it, expect } from 'vitest';
import { parseCsv, daysFor, shiftDate, convert, serialize } from './databaseLogic';
it('handles commas, embedded lines and quotation marks in CSV', () => {
  expect(parseCsv('Name,Notes\r\n"a,b","one\n""two"""')).toEqual([
    ['Name', 'Notes'],
    ['a,b', 'one\n"two"']
  ]);
  expect(() => parseCsv('"oops')).toThrow();
  expect(serialize([{ id: 'title', name: '=x', type: 'title' }], [])).toBe('"\'=x"');
  expect(() => convert({ id: 'n', name: 'N', type: 'number' }, 'NaN')).toThrow();
});
it('keeps range duration across leap day and month boundaries', () => {
  expect(shiftDate({ start: '2024-02-28', end: '2024-03-01' }, '2025-01-31')).toEqual({
    start: '2025-01-31',
    end: '2025-02-02'
  });
  expect(daysFor('2024-02-29', true)).toHaveLength(7);
  expect(daysFor('2024-02-29', false)).toContain('2024-02-29');
});
