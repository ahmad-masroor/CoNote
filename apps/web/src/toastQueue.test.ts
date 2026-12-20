import { describe, expect, it } from 'vitest';
import { dismissToast, enqueueToast, MAX_TOASTS, type ToastItem } from './toastQueue';

const toast = (id: string): ToastItem => ({ id, message: `Message ${id}`, tone: 'info' });

describe('toastQueue', () => {
  it('appends toasts without mutating the previous list', () => {
    const existing = [toast('a')];
    const next = enqueueToast(existing, toast('b'));
    expect(next.map((item) => item.id)).toEqual(['a', 'b']);
    expect(existing.map((item) => item.id)).toEqual(['a']);
  });

  it('caps the visible stack and drops the oldest toasts', () => {
    let list: ToastItem[] = [];
    for (let index = 0; index < MAX_TOASTS + 2; index += 1) {
      list = enqueueToast(list, toast(String(index)));
    }
    expect(list).toHaveLength(MAX_TOASTS);
    expect(list[0].id).toBe('2');
    expect(list.at(-1)?.id).toBe(String(MAX_TOASTS + 1));
  });

  it('dismisses a toast by id and ignores unknown ids', () => {
    const list = [toast('a'), toast('b')];
    expect(dismissToast(list, 'a').map((item) => item.id)).toEqual(['b']);
    expect(dismissToast(list, 'missing').map((item) => item.id)).toEqual(['a', 'b']);
  });
});
