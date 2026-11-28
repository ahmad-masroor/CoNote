export const ORDER_KEY_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const DEFAULT_INITIAL_ORDER_KEY = 'a0';
export const MAX_ORDER_KEY_LENGTH = 64;

const ALPHABET_LEN = ORDER_KEY_ALPHABET.length;
const MID_INDEX = Math.floor(ALPHABET_LEN / 2);

export class OrderKeyExhaustedError extends Error {
  constructor(message = 'Order key precision exhausted; page blocks require rebalancing') {
    super(message);
    this.name = 'OrderKeyExhaustedError';
  }
}

export class InvalidOrderKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOrderKeyError';
  }
}

export function isValidOrderKey(key: string): boolean {
  if (key.length === 0 || key.length > 256) {
    return false;
  }
  for (let i = 0; i < key.length; i += 1) {
    if (!ORDER_KEY_ALPHABET.includes(key[i])) {
      return false;
    }
  }
  return true;
}

function assertValidKey(key: string, label: string): void {
  if (!isValidOrderKey(key)) {
    throw new InvalidOrderKeyError(`Invalid ${label} orderKey`);
  }
}

function incrementKey(key: string): string {
  const chars = key.split('');
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    const idx = ORDER_KEY_ALPHABET.indexOf(chars[i]);
    if (idx < ALPHABET_LEN - 1) {
      chars[i] = ORDER_KEY_ALPHABET[idx + 1];
      return chars.join('');
    }
    chars[i] = ORDER_KEY_ALPHABET[0];
  }
  // All characters wrapped around ('zz...z') — extend with midpoint character.
  return `${key}${ORDER_KEY_ALPHABET[MID_INDEX]}`;
}

function decrementKey(key: string): string {
  const chars = key.split('');
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    const idx = ORDER_KEY_ALPHABET.indexOf(chars[i]);
    if (idx > 0) {
      const nextIdx = idx - 1;
      // Avoid ending a freshly decremented prefix on '0' alone if at position 0,
      // or extend with MID_INDEX when stepping down to '0' so keys remain splittable.
      if (i === chars.length - 1 && nextIdx === 0) {
        chars[i] = ORDER_KEY_ALPHABET[0];
        chars.push(ORDER_KEY_ALPHABET[MID_INDEX]);
        return chars.join('');
      }
      chars[i] = ORDER_KEY_ALPHABET[nextIdx];
      return chars.join('');
    }
    chars[i] = ORDER_KEY_ALPHABET[ALPHABET_LEN - 1];
  }
  throw new OrderKeyExhaustedError('Cannot prepend before minimum orderKey');
}

function midpointKey(before: string, after: string, maxLength: number): string {
  let prefix = '';
  let i = 0;

  while (prefix.length < maxLength) {
    const ca = i < before.length ? ORDER_KEY_ALPHABET.indexOf(before[i]) : 0;
    const cb = i < after.length ? ORDER_KEY_ALPHABET.indexOf(after[i]) : ALPHABET_LEN;

    if (ca === cb) {
      // If `before` already ended and `after[i]` is '0', no ASCII string over ALPHABET fits between them.
      if (i >= before.length && cb === 0) {
        throw new OrderKeyExhaustedError();
      }
      prefix += ORDER_KEY_ALPHABET[ca];
      i += 1;
      continue;
    }

    if (cb - ca > 1) {
      const mid = Math.floor((ca + cb) / 2);
      const candidate = `${prefix}${ORDER_KEY_ALPHABET[mid]}`;
      if (candidate.length > maxLength) {
        throw new OrderKeyExhaustedError();
      }
      return candidate;
    }

    // Adjacent characters (cb - ca === 1): keep `ca` and extend one digit deeper.
    // Because `before[i] < after[i]`, any suffix appended to `before`'s prefix stays < `after`.
    prefix += ORDER_KEY_ALPHABET[ca];
    i += 1;
    while (prefix.length < maxLength) {
      const tailCa = i < before.length ? ORDER_KEY_ALPHABET.indexOf(before[i]) : 0;
      if (ALPHABET_LEN - tailCa > 1) {
        const tailMid = Math.floor((tailCa + ALPHABET_LEN) / 2);
        const candidate = `${prefix}${ORDER_KEY_ALPHABET[tailMid]}`;
        if (candidate.length > maxLength) {
          throw new OrderKeyExhaustedError();
        }
        return candidate;
      }
      prefix += ORDER_KEY_ALPHABET[tailCa];
      i += 1;
    }
    break;
  }

  throw new OrderKeyExhaustedError();
}

/**
 * Generates a lexicographically ordered fractional index key between `before` and `after`.
 * Uses ASCII-ordered base-62 characters matching MongoDB's ascending string sort.
 */
export function generateOrderKeyBetween(
  before: string | null,
  after: string | null,
  maxLength = MAX_ORDER_KEY_LENGTH
): string {
  if (before !== null) assertValidKey(before, 'before');
  if (after !== null) assertValidKey(after, 'after');

  if (before === null && after === null) {
    return DEFAULT_INITIAL_ORDER_KEY;
  }

  if (before === null && after !== null) {
    const candidate = decrementKey(after);
    if (candidate.length > maxLength || candidate >= after) {
      throw new OrderKeyExhaustedError();
    }
    return candidate;
  }

  if (before !== null && after === null) {
    const candidate = incrementKey(before);
    if (candidate.length > maxLength || candidate <= before) {
      throw new OrderKeyExhaustedError();
    }
    return candidate;
  }

  // Both neighbors present
  if (before! >= after!) {
    throw new InvalidOrderKeyError('before orderKey must be strictly less than after orderKey');
  }

  return midpointKey(before!, after!, maxLength);
}

/**
 * Generates `count` evenly spaced, strictly ascending order keys for rebalancing a page.
 */
export function generateRebalancedOrderKeys(count: number): string[] {
  if (count <= 0) return [];

  const keys: string[] = [];
  let current = DEFAULT_INITIAL_ORDER_KEY;
  for (let i = 0; i < count; i += 1) {
    keys.push(current);
    current = incrementKey(current);
  }
  return keys;
}
