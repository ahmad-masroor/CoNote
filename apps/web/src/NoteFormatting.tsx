import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toggleMark } from 'prosemirror-commands';
import { redo, undo } from 'prosemirror-history';
import type { Mark } from 'prosemirror-model';
import { TextSelection, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import './noteFormatting.css';

const toggles = [
  { id: 'bold', label: 'Bold', glyph: 'B' },
  { id: 'italic', label: 'Italic', glyph: 'I' },
  { id: 'strike', label:'Strikethrough', glyph:'S̶' },
  { id: 'code', label:'Inline code', glyph:'<>' },
  { id: 'underline', label: 'Underline', glyph: 'U' }
] as const;
const fonts = [
  { id: 'default', label: 'Default' },
  { id: 'sans', label: 'Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Mono' }
] as const;

type Toggle = typeof toggles[number]['id'];
type Font = typeof fonts[number]['id'];
type Action = Toggle | Font | 'clear' | 'undo' | 'redo';
type Popup = Pick<EditorState, 'doc' | 'selection'> & {
  view: EditorView;
  kind: 'context' | 'font';
  x: number;
  y: number;
};

function isCurrent(popup: Popup, view: EditorView | null) {
  return view === popup.view && !view.isDestroyed &&
    view.state.doc === popup.doc && view.state.selection.eq(popup.selection);
}

function syncNativeSelection(view: EditorView, rangeOnly = false) {
  const native = view.dom.ownerDocument.getSelection();
  if (!native?.anchorNode || !native.focusNode || (rangeOnly && native.isCollapsed) ||
      !view.dom.contains(native.anchorNode) || !view.dom.contains(native.focusNode)) return false;

  const { doc, selection } = view.state;
  let next = selection;
  // A native selectionchange can still be pending when focus leaves the editor.
  if (native.rangeCount === 1) {
    const anchor = view.posAtDOM(native.anchorNode, native.anchorOffset, 1);
    const head = view.posAtDOM(native.focusNode, native.focusOffset, 1);
    if (Math.min(anchor, head) < 0 || Math.max(anchor, head) > doc.content.size) return false;
    if (anchor !== selection.anchor || head !== selection.head) {
      next = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
    }
  }
  if (rangeOnly && next.empty) return false;
  if (!next.eq(selection)) {
    if (!view.hasFocus()) return false;
    view.dispatch(view.state.tr.setSelection(next));
  }
  return !view.isDestroyed && view.state.doc === doc && view.state.selection.eq(next);
}

function selectedFormatting(state: EditorState) {
  const { selection, storedMarks, doc, schema } = state;
  const counts = { code:0, strike:0, bold: 0, italic: 0, underline: 0 };
  let hasMarks = false;
  let runs = 0;
  let family: Font | 'mixed' = 'default';
  const inspect = (marks: readonly Mark[]) => {
    hasMarks ||= marks.length > 0;
    for (const { id } of toggles) if (schema.marks[id].isInSet(marks)) counts[id]++;
    const next = schema.marks.font.isInSet(marks)?.attrs.family ?? 'default';
    family = !runs || family === next ? next : 'mixed';
    runs++;
  };
  if (selection.empty) {
    if (selection.$from.parent.type.allowsMarkType(schema.marks.font) && selection.$from.parent.inlineContent) {
      inspect(storedMarks ?? selection.$from.marks());
    }
  } else {
    for (const { $from, $to } of selection.ranges) doc.nodesBetween($from.pos, $to.pos, (node, _pos, parent) => {
      if (node.isInline && parent?.type.allowsMarkType(schema.marks.font)) inspect(node.marks);
    });
  }
  return {
    family,
    canFormat: runs > 0,
    canClear: hasMarks,
    pressed: (id: Toggle): boolean | 'mixed' => counts[id] === 0 ? false : counts[id] === runs ? true : 'mixed'
  };
}

const menuItems = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));

export default function NoteFormatting({ view, revision }: { view: EditorView | null; revision: number }) {
  const [popup, setPopup] = useState<Popup | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const fontRef = useRef<HTMLButtonElement>(null);
  const popupId = useId();

  useLayoutEffect(() => {
    if (!view || view.isDestroyed) return;
    const { dom } = view;
    let pointerType = '';
    const rememberPointer = (event: PointerEvent) => { pointerType = event.pointerType; };
    const openContext = (x: number, y: number) => {
      const { doc, selection } = view.state;
      setPopup({ view, kind: 'context', doc, selection, x, y });
    };
    const onContext = (event: MouseEvent) => {
      const device = (event as PointerEvent).pointerType || pointerType;
      if (event.defaultPrevented || (device && device !== 'mouse') ||
          (event.button !== 2 && !(event.button === 0 && event.ctrlKey)) ||
          view.isDestroyed || view.composing || !syncNativeSelection(view, true)) return;
      event.preventDefault();
      openContext(event.clientX, event.clientY);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
          !(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) ||
          view.isDestroyed || view.composing || !view.hasFocus() || !syncNativeSelection(view)) return;
      const { left, bottom } = view.coordsAtPos(view.state.selection.head);
      event.preventDefault();
      openContext(left, bottom);
    };
    dom.addEventListener('pointerdown', rememberPointer, { passive: true });
    dom.addEventListener('contextmenu', onContext);
    dom.addEventListener('keydown', onKey);
    return () => {
      dom.removeEventListener('pointerdown', rememberPointer);
      dom.removeEventListener('contextmenu', onContext);
      dom.removeEventListener('keydown', onKey);
    };
  }, [view]);

  useLayoutEffect(() => {
    if (!popup || isCurrent(popup, view)) return;
    if (view === popup.view && !view.isDestroyed && !view.composing &&
        popupRef.current?.contains(view.dom.ownerDocument.activeElement)) {
      if (popup.kind === 'font' && fontRef.current && !fontRef.current.disabled) fontRef.current.focus({ preventScroll: true });
      else view.focus();
    }
    setPopup(null);
  }, [popup, view, revision]);

  useLayoutEffect(() => {
    const menu = popupRef.current;
    if (!menu || !popup || !isCurrent(popup, view)) return;
    const owner = menu.ownerDocument;
    const win = owner.defaultView!;
    const viewport = win.visualViewport;
    const place = () => {
      const gap = 8;
      const left = (viewport?.offsetLeft ?? 0) + gap;
      const top = (viewport?.offsetTop ?? 0) + gap;
      const width = (viewport?.width ?? owner.documentElement.clientWidth) - 2 * gap;
      const height = (viewport?.height ?? owner.documentElement.clientHeight) - 2 * gap;
      menu.style.maxWidth = `${Math.max(0, width)}px`;
      menu.style.maxHeight = `${Math.max(0, height)}px`;
      const rect = menu.getBoundingClientRect();
      const anchor = popup.kind === 'font' ? fontRef.current?.getBoundingClientRect() : null;
      menu.style.left = `${Math.max(left, Math.min(anchor?.left ?? popup.x, left + width - rect.width))}px`;
      menu.style.top = `${Math.max(top, Math.min(anchor ? anchor.bottom + 4 : popup.y, top + height - rect.height))}px`;
    };
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.contains(target) && !(popup.kind === 'font' && fontRef.current?.contains(target))) {
        setPopup(current => current === popup ? null : current);
      }
    };
    place();
    menuItems(menu)[0]?.focus({ preventScroll: true });
    owner.addEventListener('pointerdown', onOutside, true);
    win.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      owner.removeEventListener('pointerdown', onOutside, true);
      win.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [popup, view]);

  if (!view || view.isDestroyed) return null;

  const { canFormat, canClear, family, pressed } = selectedFormatting(view.state);
  const fontLabel = `Font: ${fonts.find(font => font.id === family)?.label ?? 'Mixed'}`;
  const actions = [
    { id: 'clear', label: 'Clear formatting', short: 'Clear', enabled: canClear },
    { id: 'undo', label: 'Undo', short: 'Undo', enabled: undo(view.state) },
    { id: 'redo', label: 'Redo', short: 'Redo', enabled: redo(view.state) }
  ] as const;
  const activePopup = popup?.view === view ? popup : null;
  const fontOpen = activePopup?.kind === 'font';

  const dismiss = () => {
    setPopup(null);
    if (view.isDestroyed || view.composing) return;
    if (fontOpen && fontRef.current && !fontRef.current.disabled) fontRef.current.focus({ preventScroll: true });
    else view.focus();
  };

  const run = (action: Action, from?: Popup) => {
    setPopup(null);
    if (view.isDestroyed || view.composing) return;
    // Check again at activation, even if React hasn't rendered the new revision yet.
    if (!from || isCurrent(from, view)) {
      const { state } = view;
      const { selection, schema: { marks } } = state;
      if (action === 'undo' || action === 'redo') {
        (action === 'undo' ? undo : redo)(state, view.dispatch, view);
      } else if (action === 'strike' || action === 'code' || action === 'bold' || action === 'italic' || action === 'underline') {
        toggleMark(marks[action])(state, view.dispatch, view);
      } else if (toggleMark(marks.font)(state)) {
        const tr = state.tr;
        const mark = action === 'clear' || action === 'default' ? null : marks.font.create({ family: action });
        if (selection.empty) {
          if (mark) tr.addStoredMark(mark);
          else if (action === 'clear') tr.setStoredMarks([]);
          else tr.removeStoredMark(marks.font);
        } else {
          for (const { $from, $to } of selection.ranges) {
            if (mark) tr.addMark($from.pos, $to.pos, mark);
            else tr.removeMark($from.pos, $to.pos, action === 'clear' ? undefined : marks.font);
          }
        }
        if (tr.docChanged || tr.storedMarksSet) view.dispatch(tr);
      }
    }
    if (!view.isDestroyed) view.focus();
  };

  return <>
    <div className="note-format-toolbar" role="group" aria-label="Note formatting" onPointerDownCapture={() => {
      if (!view.isDestroyed && !view.composing && view.hasFocus()) syncNativeSelection(view);
    }} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
      }
    }}>
      {toggles.map(({ id, label, glyph }) => <button key={id} type="button" data-format={id} aria-label={label}
        title={label} aria-pressed={pressed(id)} disabled={!canFormat} onClick={() => run(id)}>{glyph}</button>)}
      <button ref={fontRef} type="button" aria-haspopup="menu" aria-expanded={fontOpen} aria-controls={fontOpen ? popupId : undefined}
        aria-label={fontLabel} title={fontLabel} disabled={!canFormat} onClick={event => {
          if (fontOpen) { dismiss(); return; }
          if (view.isDestroyed || view.composing || !toggleMark(view.state.schema.marks.font)(view.state)) return;
          const { doc, selection } = view.state;
          const { left, bottom } = event.currentTarget.getBoundingClientRect();
          setPopup({ view, kind: 'font', doc, selection, x: left, y: bottom });
        }}>Font<span className="note-format-chevron" aria-hidden="true" /></button>
      {actions.map(({ id, label, short, enabled }) => <button key={id} type="button" aria-label={label}
        title={label} disabled={!enabled} onClick={() => run(id)}>{short}</button>)}
    </div>
    {activePopup && createPortal(
      <div ref={popupRef} className="note-format-menu" id={popupId} role="menu" aria-label={fontOpen ? 'Font' : 'Note formatting'}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && !(fontOpen && event.relatedTarget === fontRef.current)) {
            setPopup(current => current === activePopup ? null : current);
          }
        }} onKeyDown={event => {
          if (event.key === 'Escape' || event.key === 'Tab') {
            if (event.key === 'Escape') event.preventDefault();
            event.stopPropagation();
            dismiss();
          } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            const items = menuItems(event.currentTarget);
            const index = items.indexOf(event.target as HTMLButtonElement);
            if (event.key === 'Home') items[0]?.focus();
            else if (event.key === 'End') items.at(-1)?.focus();
            else if (event.key === 'ArrowDown') items[(index + 1) % items.length]?.focus();
            else items[(index + items.length - 1) % items.length]?.focus();
          }
        }}>
        {!fontOpen && <>
          {toggles.map(({ id, label }) => <button key={id} type="button" role="menuitemcheckbox" tabIndex={-1}
            aria-checked={pressed(id)} aria-disabled={!canFormat} onClick={() => { if (canFormat) run(id, activePopup); }}>{label}</button>)}
          <div role="separator" />
        </>}
        <div role="group" aria-label="Font">
          {!fontOpen && <div className="note-format-caption" aria-hidden="true">Font</div>}
          {fonts.map(({ id, label }) => <button key={id} type="button" role="menuitemradio" tabIndex={-1}
            data-font={id} aria-checked={family === id} aria-disabled={!canFormat}
            onClick={() => { if (canFormat) run(id, activePopup); }}>{label}</button>)}
        </div>
        {!fontOpen && <>
          <div role="separator" />
          {actions.map(({ id, label, enabled }) => <button key={id} type="button" role="menuitem" tabIndex={-1}
            aria-disabled={!enabled} onClick={() => { if (enabled) run(id, activePopup); }}>{label}</button>)}
        </>}
      </div>, view.dom.ownerDocument.body
    )}
  </>;
}
