export type ToastTone = 'info' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export const MAX_TOASTS = 4;

export function enqueueToast(list: readonly ToastItem[], toast: ToastItem): ToastItem[] {
  const next = [...list, toast];
  return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next;
}

export function dismissToast(list: readonly ToastItem[], id: string): ToastItem[] {
  return list.filter((toast) => toast.id !== id);
}
