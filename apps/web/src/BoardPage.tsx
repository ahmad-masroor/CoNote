import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';
import { BOARD_COLORS, type BoardCard, type BoardColor, type BoardLayout, type BoardResponse, type Workspace } from '@conote/contracts';
import { api } from './api';
import {
  addSpace, colorForPerson, filterCards, groupByPerson, initials, moveCard, pruneLayout, recolorSpace, relativeTime,
  removeSpace, renameSpace, resolveSpaces, shiftSpace, UNSORTED, type Space
} from './boardLogic';
import { Icon } from './workspaceUI';
import './board.css';

type Mode = 'spaces' | 'people';
type CachedLayout = { layout: BoardLayout; pending: boolean };
const EMPTY: BoardLayout = { sections: [] };
const MODE_KEY = 'conote-board-mode';
const COLOR_NAMES: Record<BoardColor, string> = { clay: 'Clay', moss: 'Moss', sky: 'Sky', plum: 'Plum', amber: 'Amber', slate: 'Slate' };

const cacheKey = (userId: string, workspaceId: string) => `conote-board:${userId}:${workspaceId}`;
function readCache(userId: string, workspaceId: string): CachedLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey(userId, workspaceId)) ?? 'null');
    if (saved && Array.isArray(saved.layout?.sections)) return { layout: saved.layout, pending: Boolean(saved.pending) };
  } catch { /* Fall back to an empty board. */ }
  return { layout: EMPTY, pending: false };
}
function writeCache(userId: string, workspaceId: string, value: CachedLayout) {
  try { localStorage.setItem(cacheKey(userId, workspaceId), JSON.stringify(value)); } catch { /* Storage may be blocked. */ }
}

/** Animates cards from where they were to where they are after a re-render, so moves read as motion, not jumps. */
function useFlip(root: RefObject<HTMLElement>, signature: string, view: string) {
  const previous = useRef(new Map<string, { x: number; y: number }>());
  const lastView = useRef(view);
  useLayoutEffect(() => {
    const container = root.current;
    if (!container) return;
    // Switching views or filtering rebuilds the layout; only real moves inside one view should animate.
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || lastView.current !== view;
    lastView.current = view;
    const origin = container.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    container.querySelectorAll<HTMLElement>('[data-flip]').forEach(element => {
      const rect = element.getBoundingClientRect();
      const at = { x: rect.left - origin.left, y: rect.top - origin.top };
      next.set(element.dataset.flip!, at);
      const was = previous.current.get(element.dataset.flip!);
      if (!reduce && was && (Math.abs(was.x - at.x) > 1 || Math.abs(was.y - at.y) > 1) && element.animate) {
        element.animate(
          [{ transform: `translate(${was.x - at.x}px, ${was.y - at.y}px)` }, { transform: 'translate(0, 0)' }],
          { duration: 260, easing: 'cubic-bezier(.2,.75,.24,1)' }
        );
      }
    });
    previous.current = next;
  }, [signature]);
}

function Avatar({ name, id }: { name: string; id: string }) {
  return <span className="board-avatar" data-color={colorForPerson(id)} aria-hidden="true">{initials(name)}</span>;
}

type CardProps = {
  card: BoardCard;
  index: number;
  draggable: boolean;
  dragging: boolean;
  onDragStart: (event: DragEvent, card: BoardCard) => void;
  onDragEnd: () => void;
  menu?: React.ReactNode;
};

function Card({ card, index, draggable, dragging, onDragStart, onDragEnd, menu }: CardProps) {
  const person = card.lastEditor ?? card.creator;
  return <article className={`board-card${dragging ? ' is-dragging' : ''}`} data-flip={card.id} data-card={card.id}
    style={{ ['--i' as string]: Math.min(index, 14) }} draggable={draggable}
    onDragStart={event => onDragStart(event, card)} onDragEnd={onDragEnd}>
    <a className="board-card-link" href={`#/p/${card.id}`} draggable={false}>
      <span className="board-card-head">
        <span className="board-card-icon" aria-hidden="true">{card.icon ? card.icon : <Icon name="page" />}</span>
        <span className="board-card-title">{card.title}</span>
      </span>
      {card.parentTitle && <span className="board-card-trail">in {card.parentTitle}</span>}
      {card.snippet ? <span className="board-card-snippet">{card.snippet}</span> : <span className="board-card-snippet is-empty">No content yet</span>}
      <span className="board-card-foot">
        {person ? <><Avatar name={person.name} id={person.id} /><span className="board-card-who">{person.name}</span></> : <span className="board-card-who">Former member</span>}
        <span aria-hidden="true">·</span>
        <time dateTime={card.updatedAt} title={new Date(card.updatedAt).toLocaleString()}>{relativeTime(card.updatedAt)}</time>
      </span>
    </a>
    {menu}
  </article>;
}

function usePopoverClose(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    const onClick = (event: MouseEvent) => { if (!(event.target as Element).closest('[data-popover]')) close(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  }, [open, close]);
}

export default function BoardPage({ workspace, userId }: { workspace: Workspace; userId: string }) {
  const [cards, setCards] = useState<BoardCard[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [layout, setLayoutState] = useState<BoardLayout>(() => readCache(userId, workspace.id).layout);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === 'people' ? 'people' : 'spaces'));
  const [query, setQuery] = useState('');
  const [error, setError] = useState(''), [saveError, setSaveError] = useState(''), [attempt, retry] = useState(0);
  const [drag, setDrag] = useState<{ cardId: string } | null>(null);
  const [over, setOver] = useState<{ spaceId: string; index: number } | null>(null);
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [spaceMenu, setSpaceMenu] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [entering, setEntering] = useState(true);
  const [announce, setAnnounce] = useState('');
  const canvas = useRef<HTMLDivElement>(null);
  const layoutRef = useRef(layout);
  const dirty = useRef(readCache(userId, workspace.id).pending);
  const saving = useRef<ReturnType<typeof setTimeout>>();
  const loadedAt = useRef(0);

  const persist = useCallback(async () => {
    clearTimeout(saving.current);
    saving.current = undefined;
    if (!dirty.current) return;
    const snapshot = layoutRef.current;
    try {
      await api.put<BoardLayout>(`/workspaces/${workspace.id}/board-layout`, snapshot);
      if (layoutRef.current === snapshot) { dirty.current = false; writeCache(userId, workspace.id, { layout: snapshot, pending: false }); }
      setSaveError('');
    } catch (failure) {
      setSaveError((failure as Error).message || 'Could not save');
    }
  }, [userId, workspace.id]);

  const setLayout = useCallback((next: BoardLayout) => {
    layoutRef.current = next;
    dirty.current = true;
    setLayoutState(next);
    writeCache(userId, workspace.id, { layout: next, pending: true });
    clearTimeout(saving.current);
    saving.current = setTimeout(() => void persist(), 450);
  }, [persist, userId, workspace.id]);

  // Load cards and the saved layout. An unsaved local layout (for example after being offline) is sent up, not replaced.
  useEffect(() => {
    let alive = true;
    setError('');
    Promise.all([
      api.get<BoardResponse>(`/workspaces/${workspace.id}/board`),
      api.get<BoardLayout>(`/workspaces/${workspace.id}/board-layout`)
    ]).then(([board, saved]) => {
      if (!alive) return;
      loadedAt.current = Date.now();
      setCards(board.cards);
      setTruncated(board.truncated);
      if (dirty.current) { void persist(); return; }
      layoutRef.current = saved;
      setLayoutState(saved);
      writeCache(userId, workspace.id, { layout: saved, pending: false });
    }, failure => { if (alive) setError(failure.message || 'Could not load the board'); });
    return () => { alive = false; };
  }, [workspace.id, userId, attempt, persist]);

  // Flush a pending save when leaving, and retry after reconnecting.
  useEffect(() => {
    const online = () => void persist();
    addEventListener('online', online);
    return () => { removeEventListener('online', online); void persist(); };
  }, [persist]);

  // Refresh the cards when returning to the tab after a while, so teammates' work shows up.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - loadedAt.current < 30_000) return;
      api.get<BoardResponse>(`/workspaces/${workspace.id}/board`).then(board => {
        loadedAt.current = Date.now();
        setCards(board.cards);
        setTruncated(board.truncated);
      }, () => undefined);
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [workspace.id]);

  useEffect(() => { const timer = setTimeout(() => setEntering(false), 1200); return () => clearTimeout(timer); }, []);
  useEffect(() => { try { localStorage.setItem(MODE_KEY, mode); } catch { /* Preference only. */ } }, [mode]);
  usePopoverClose(Boolean(cardMenu || spaceMenu), useCallback(() => { setCardMenu(null); setSpaceMenu(null); setConfirmDelete(null); }, []));

  const known = cards ?? [];
  const pruned = useMemo(() => pruneLayout(layout, known), [layout, cards]);
  const shown = useMemo(() => filterCards(known, query), [cards, query]);
  const { spaces, unsorted } = useMemo(() => resolveSpaces(pruned, shown), [pruned, shown]);
  const groups = useMemo(() => groupByPerson(shown), [shown]);
  const filtering = query.trim().length > 0;
  useFlip(canvas, `${mode}|${query}|${spaces.map(space => `${space.id}:${space.cards.map(card => card.id).join(',')}`).join(';')}|${unsorted.map(card => card.id).join(',')}`, `${mode}|${query}`);

  const change = (next: BoardLayout, message?: string) => { setLayout(next); if (message) setAnnounce(message); };
  const titleOf = (id: string) => (id === UNSORTED ? 'Unsorted' : pruned.sections.find(section => section.id === id)?.title ?? 'space');
  const place = (cardId: string, spaceId: string, index: number) => {
    const card = known.find(item => item.id === cardId);
    change(moveCard(pruned, cardId, spaceId, index), `Moved ${card?.title ?? 'page'} to ${titleOf(spaceId)}`);
  };

  function startDrag(event: DragEvent, card: BoardCard) {
    event.dataTransfer.setData('application/x-conote-card', card.id);
    event.dataTransfer.effectAllowed = 'move';
    setDrag({ cardId: card.id });
    setCardMenu(null);
  }
  function overSpace(event: DragEvent, spaceId: string, list: BoardCard[]) {
    if (!drag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-card]')].filter(element => element.dataset.card !== drag.cardId);
    let index = items.length;
    for (let i = 0; i < items.length && spaceId !== UNSORTED; i++) {
      const rect = items[i].getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) { index = i; break; }
    }
    // Index among the visible cards without the dragged one, matching how moveCard removes it first.
    const visibleIds = list.map(card => card.id).filter(id => id !== drag.cardId);
    const clamped = Math.min(index, visibleIds.length);
    if (!over || over.spaceId !== spaceId || over.index !== clamped) setOver({ spaceId, index: clamped });
  }
  function dropOn(event: DragEvent, spaceId: string, list: BoardCard[]) {
    event.preventDefault();
    const cardId = event.dataTransfer.getData('application/x-conote-card') || drag?.cardId;
    const target = over?.spaceId === spaceId ? over.index : list.length;
    setDrag(null);
    setOver(null);
    if (!cardId) return;
    // Positions in the saved layout ignore unsorted and filtered-out cards, so translate the visible index.
    const section = pruned.sections.find(item => item.id === spaceId);
    const visible = list.map(card => card.id).filter(id => id !== cardId);
    const before = visible[target];
    const saved = section ? section.pageIds.filter(id => id !== cardId) : [];
    place(cardId, spaceId, before ? Math.max(0, saved.indexOf(before)) : saved.length);
  }

  function nudge(cardId: string, space: Space, delta: -1 | 1) {
    const ids = space.cards.map(card => card.id);
    const from = ids.indexOf(cardId), to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const section = pruned.sections.find(item => item.id === space.id);
    const reference = ids[to];
    const saved = (section?.pageIds ?? []).filter(id => id !== cardId);
    const at = saved.indexOf(reference);
    place(cardId, space.id, delta === 1 ? at + 1 : at);
    setCardMenu(null);
  }

  const menuFor = (card: BoardCard, space: Space | null) => {
    const open = cardMenu === card.id;
    const index = space?.cards.findIndex(item => item.id === card.id) ?? -1;
    return <div className="board-menu-wrap" data-popover>
      <button type="button" className="board-icon-button board-card-menu-button" aria-expanded={open}
        aria-label={`Move ${card.title}`} onClick={() => { setCardMenu(open ? null : card.id); setSpaceMenu(null); }}>
        <span aria-hidden="true">⋯</span>
      </button>
      {open && <div className="board-menu" role="group" aria-label={`Move ${card.title}`}>
        <p className="board-menu-label">Move to</p>
        {pruned.sections.map(section => <button key={section.id} type="button" aria-pressed={space?.id === section.id}
          onClick={() => { place(card.id, section.id, 9999); setCardMenu(null); }}>
          <span className="board-dot" data-color={section.color} aria-hidden="true" />{section.title}
        </button>)}
        <button type="button" aria-pressed={!space} onClick={() => { place(card.id, UNSORTED, 0); setCardMenu(null); }}>
          <span className="board-dot is-plain" aria-hidden="true" />Unsorted
        </button>
        {space && space.cards.length > 1 && <>
          <p className="board-menu-label">Order</p>
          <button type="button" disabled={index <= 0} onClick={() => nudge(card.id, space, -1)}>Move earlier</button>
          <button type="button" disabled={index >= space.cards.length - 1} onClick={() => nudge(card.id, space, 1)}>Move later</button>
        </>}
      </div>}
    </div>;
  };

  function newSpace() {
    const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const next = addSpace(pruned, 'New space', id);
    if (next === pruned) { setAnnounce('You can have up to 20 spaces.'); return; }
    change(next, 'Added a new space');
    setEditing(id);
    setMode('spaces');
  }

  const renderSpace = (space: Space, auto = false) => {
    const id = auto ? UNSORTED : space.id;
    const isOver = drag && over?.spaceId === id;
    const menuOpen = spaceMenu === id;
    const position = pruned.sections.findIndex(section => section.id === id);
    const list = space.cards;
    const hint = <li key="hint" className="board-drop-hint" aria-hidden="true" />;
    const rows: React.ReactNode[] = list.filter(card => card.id !== drag?.cardId || !isOver).map((card, i) => (
      <li key={card.id}><Card card={card} index={i} draggable dragging={drag?.cardId === card.id} onDragStart={startDrag}
        onDragEnd={() => { setDrag(null); setOver(null); }} menu={menuFor(card, auto ? null : space)} /></li>
    ));
    if (isOver && !auto) rows.splice(Math.min(over!.index, rows.length), 0, hint);
    return <section key={id} className={`board-space${isOver ? ' is-over' : ''}${auto ? ' is-auto board-tray' : ''}`} data-color={auto ? 'plain' : space.color}
      aria-labelledby={`space-${id}`} onDragOver={event => overSpace(event, id, list)} onDrop={event => dropOn(event, id, list)}
      onDragLeave={event => { if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setOver(current => (current?.spaceId === id ? null : current)); }}>
      <header className="board-space-head">
        <span className="board-dot" data-color={auto ? 'plain' : space.color} aria-hidden="true" />
        {editing === id
          ? <input className="board-space-input" aria-label="Space name" defaultValue={space.title} autoFocus maxLength={60}
            onFocus={event => event.currentTarget.select()}
            onBlur={event => { change(renameSpace(pruned, id, event.currentTarget.value)); setEditing(null); }}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = space.title; event.currentTarget.blur(); } }} />
          : <h2 id={`space-${id}`} className="board-space-title">{auto ? 'Unsorted' : space.title}</h2>}
        <span className="board-count" aria-label={`${list.length} ${list.length === 1 ? 'page' : 'pages'}`}>{list.length}</span>
        {!auto && <div className="board-menu-wrap" data-popover>
          <button type="button" className="board-icon-button" aria-expanded={menuOpen} aria-label={`${space.title} options`}
            onClick={() => { setSpaceMenu(menuOpen ? null : id); setCardMenu(null); setConfirmDelete(null); }}><span aria-hidden="true">⋯</span></button>
          {menuOpen && <div className="board-menu is-end" role="group" aria-label={`${space.title} options`}>
            <button type="button" onClick={() => { setEditing(id); setSpaceMenu(null); }}>Rename</button>
            <p className="board-menu-label">Colour</p>
            <div className="board-swatches" role="group" aria-label="Colour">{BOARD_COLORS.map(color => <button key={color} type="button" className="board-swatch" data-color={color}
              aria-label={COLOR_NAMES[color]} aria-pressed={space.color === color} onClick={() => change(recolorSpace(pruned, id, color))} />)}</div>
            <p className="board-menu-label">Position</p>
            <button type="button" disabled={position <= 0} onClick={() => change(shiftSpace(pruned, id, -1), `Moved ${space.title} earlier`)}>Move earlier</button>
            <button type="button" disabled={position >= pruned.sections.length - 1} onClick={() => change(shiftSpace(pruned, id, 1), `Moved ${space.title} later`)}>Move later</button>
            <button type="button" className="is-danger" onClick={() => {
              if (list.length && confirmDelete !== id) { setConfirmDelete(id); return; }
              change(removeSpace(pruned, id), `Deleted ${space.title}. Its pages are in Unsorted.`);
              setSpaceMenu(null);
            }}>{confirmDelete === id ? `Delete (${list.length} pages move to Unsorted)` : 'Delete space'}</button>
          </div>}
        </div>}
      </header>
      {auto && list.length > 0 && <p className="board-space-note">Pages you have not placed yet. Drag one into a space below, or use its ⋯ menu.</p>}
      <ul className="board-cards">
        {rows}
        {!list.length && !isOver && <li className="board-empty">{filtering ? 'No matching pages' : auto ? 'Everything is in a space' : 'Drag pages here'}</li>}
      </ul>
    </section>;
  };

  const header = <header className="board-head">
    <div>
      <p className="eyebrow">{workspace.name}</p>
      <h1 className="display">Board</h1>
      <p className="board-lede">{mode === 'spaces' ? 'Arrange your pages into spaces by topic. Only you see this arrangement.' : 'See each person’s most recent work at a glance.'}</p>
    </div>
    <div className="board-tools">
      <div className="board-switch" role="group" aria-label="Group pages by">
        <button type="button" aria-pressed={mode === 'spaces'} onClick={() => setMode('spaces')}>Spaces</button>
        <button type="button" aria-pressed={mode === 'people'} onClick={() => setMode('people')}>Teammates</button>
      </div>
      <label className="board-search"><span className="sr-only">Filter pages</span><Icon name="search" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter pages" /></label>
      <button type="button" className="btn ghost" onClick={() => retry(n => n + 1)} aria-label="Refresh board" title="Refresh"><Icon name="refresh" /></button>
      {mode === 'spaces' && <button type="button" className="btn dark" onClick={newSpace}><Icon name="plus" /> New space</button>}
    </div>
  </header>;

  return <section className="board" aria-busy={!cards && !error}>
    {header}
    <p className="sr-only" role="status" aria-live="polite">{announce}</p>
    {saveError && <p className="board-banner" role="alert">Your arrangement is kept on this device and will save when the connection returns. <button type="button" className="link" onClick={() => void persist()}>Try now</button></p>}
    {truncated && <p className="board-banner" role="status">Showing the {cards?.length} most recently active pages.</p>}
    {error ? <div className="board-state" role="alert"><p>Could not load the board. {error}</p><button type="button" className="btn ghost" onClick={() => retry(n => n + 1)}>Try again</button></div>
      : !cards ? <div className="board-canvas" aria-label="Loading board" role="status">{[0, 1, 2].map(i => <div key={i} className="board-space board-skeleton" style={{ ['--i' as string]: i }}>
        <div className="skel skel-title" />{[0, 1, 2].map(j => <div key={j} className="skel skel-card" />)}</div>)}</div>
      : !known.length ? <div className="board-state"><h2>No pages yet</h2><p>Create a page from the sidebar and it will appear here as a card.</p></div>
      : mode === 'spaces'
        ? <div ref={canvas} className={`board-canvas${entering ? ' is-entering' : ''}`}>
          {!pruned.sections.length && !filtering && <aside className="board-hint"><div><h2>Make your first space</h2>
            <p>A space is a named area for one topic, like “Launch” or “Study”. Create one, then drag pages into it.</p></div>
            <button type="button" className="btn dark" onClick={newSpace}><Icon name="plus" /> New space</button></aside>}
          {renderSpace({ id: UNSORTED, title: 'Unsorted', color: 'slate', cards: unsorted }, true)}
          {spaces.map(space => renderSpace(space))}
        </div>
        : <div ref={canvas} className={`board-people${entering ? ' is-entering' : ''}`}>
          {!groups.length && <div className="board-state"><p>No pages match “{query}”.</p></div>}
          {groups.map(group => <section key={group.key} className="board-person" data-color={group.person ? colorForPerson(group.person.id) : 'plain'} aria-labelledby={`person-${group.key}`}>
            <header className="board-person-head">
              {group.person ? <Avatar name={group.person.name} id={group.person.id} /> : <span className="board-avatar" aria-hidden="true">?</span>}
              <div><h2 id={`person-${group.key}`}>{group.person?.name ?? 'Former members'}{group.person?.id === userId && <span className="board-you"> (you)</span>}</h2>
                <p>{group.cards.length} {group.cards.length === 1 ? 'page' : 'pages'} · active <time dateTime={group.latest}>{relativeTime(group.latest)}</time></p></div>
            </header>
            <ul className="board-cards is-grid">{group.cards.map((card, i) => <li key={card.id}>
              <Card card={card} index={i} draggable={false} dragging={false} onDragStart={startDrag} onDragEnd={() => undefined} /></li>)}</ul>
          </section>)}
        </div>}
  </section>;
}
