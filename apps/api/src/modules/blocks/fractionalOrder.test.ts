import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INITIAL_ORDER_KEY,
  generateOrderKeyBetween,
  generateRebalancedOrderKeys,
  InvalidOrderKeyError,
  isValidOrderKey,
  OrderKeyExhaustedError
} from './fractionalOrder.js';

describe('Fractional ordering keys', () => {
  it('generates default initial key when both neighbors are null', () => {
    expect(generateOrderKeyBetween(null, null)).toBe(DEFAULT_INITIAL_ORDER_KEY);
  });

  it('appends 150 items in strictly ascending ASCII lexicographic order', () => {
    const keys: string[] = [generateOrderKeyBetween(null, null)];
    for (let i = 0; i < 150; i += 1) {
      keys.push(generateOrderKeyBetween(keys[keys.length - 1], null));
    }

    for (let i = 1; i < keys.length; i += 1) {
      expect(keys[i - 1] < keys[i]).toBe(true);
      expect(isValidOrderKey(keys[i])).toBe(true);
    }
  });

  it('prepends 150 items in strictly descending ASCII lexicographic order', () => {
    const keys: string[] = [generateOrderKeyBetween(null, null)];
    for (let i = 0; i < 150; i += 1) {
      keys.unshift(generateOrderKeyBetween(null, keys[0]));
    }

    for (let i = 1; i < keys.length; i += 1) {
      expect(keys[i - 1] < keys[i]).toBe(true);
      expect(isValidOrderKey(keys[i - 1])).toBe(true);
    }
  });

  it('generates midpoints for insert-between including adjacent characters like a0 and a1', () => {
    const mid = generateOrderKeyBetween('a0', 'a1');
    expect('a0' < mid && mid < 'a1').toBe(true);

    // Repeatedly split in the same tight interval 40 times
    let left = 'a0';
    const right = 'a1';
    for (let i = 0; i < 40; i += 1) {
      const next = generateOrderKeyBetween(left, right);
      expect(left < next && next < right).toBe(true);
      left = next;
    }
  });

  it('detects key precision exhaustion and generates clean rebalanced keys', () => {
    expect(() => generateOrderKeyBetween('a0', 'a1', 2)).toThrow(OrderKeyExhaustedError);
    expect(() => generateOrderKeyBetween('a', 'a0')).toThrow(OrderKeyExhaustedError);
    expect(() => generateOrderKeyBetween(null, '0')).toThrow(OrderKeyExhaustedError);

    expect(() => generateOrderKeyBetween('a1', 'a0')).toThrow(InvalidOrderKeyError);
    expect(() => generateOrderKeyBetween('a0', 'a0')).toThrow(InvalidOrderKeyError);
    expect(() => generateOrderKeyBetween('bad-key!', null)).toThrow(InvalidOrderKeyError);

    const rebalanced = generateRebalancedOrderKeys(75);
    expect(rebalanced).toHaveLength(75);
    for (let i = 1; i < rebalanced.length; i += 1) {
      expect(rebalanced[i - 1] < rebalanced[i]).toBe(true);
    }
  });
});
