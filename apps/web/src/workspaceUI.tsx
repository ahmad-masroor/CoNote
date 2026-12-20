import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

type DialogProps = Omit<ComponentPropsWithoutRef<'dialog'>, 'onClose'> & {
  open: boolean;
  onDismiss: () => void;
};

export function Dialog({ open, onDismiss, ...props }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-dialog-focus]')?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return <dialog {...props} ref={ref}
    onCancel={event => { event.preventDefault(); onDismiss(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onDismiss();
    }} />;
}

const icons = {
  panel: 'M4 4h16v16H4z M9 4v16',
  close: 'm6 6 12 12 M18 6 6 18',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.75 4.25L20 20',
  plus: 'M12 5v14 M5 12h14',
  chevron: 'm9 5 7 7-7 7',
  page: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  overview: 'M4 19h16v2H4z M6 19V5h12v14 M9 9h6 M9 13h6',
  board: 'M4 4h6v9H4z M14 4h6v5h-6z M14 13h6v7h-6z M4 17h6v3H4z',
  people: 'M14 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM4 19v-1a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v1 M17 6a3 3 0 0 1 0 5 M19 14a4 4 0 0 1 2 4v1',
  import: 'M12 3v12 m-4-4 4 4 4-4 M5 15v5h14v-5',
  trash: 'M5 7h14 M9 7V4h6v3 M7 7l1 13h8l1-13 M10 11v6 M14 11v6',
  arrow: 'M5 12h14 m-5-5 5 5-5 5',
  refresh: 'M20 10a8 8 0 1 0-1.5 7 M20 4v6h-6',
  settings: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7 M19.4 15a1.8 1.8 0 0 0 .36 1.99l.06.06-1.8 3.12-.08-.02a1.8 1.8 0 0 0-1.83.78l-.04.07h-3.6l-.04-.07a1.8 1.8 0 0 0-1.83-.78l-.08.02-1.8-3.12.06-.06A1.8 1.8 0 0 0 9.16 15l-.07-.04v-3.6l.07-.04a1.8 1.8 0 0 0 .78-1.83l-.02-.08 3.12-1.8.06.06a1.8 1.8 0 0 0 1.99.36l.04-.07h3.6l.04.07a1.8 1.8 0 0 0 1.83.78l.08-.02 1.8 3.12-.06.06A1.8 1.8 0 0 0 22 13.98l.07.04v3.6z',
} as const;

export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}
