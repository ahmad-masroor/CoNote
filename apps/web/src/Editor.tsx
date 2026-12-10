import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Block as BlockT, BlockOperationType, Page, ServerPermissionRevoked, UserPresence, UserSummary, Workspace } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { blockSaveStatus, blockWithDraft, createBlockDrafts, type BlockDraft } from './blockDrafts';
import { createPageBlocks } from './pageBlocks';

const TYPES: [BlockT['type'], string][] = [['paragraph', 'Text'], ['heading_1', 'Heading 1'], ['heading_2', 'Heading 2'], ['heading_3', 'Heading 3'], ['bullet_list', 'Bulleted list'], ['numbered_list', 'Numbered list'], ['checklist', 'To-do'], ['code_block', 'Code'], ['quote', 'Quote'], ['callout', 'Callout'], ['divider', 'Divider']];
const LISTY = ['bullet_list', 'numbered_list', 'checklist'];
const sort = (b: BlockT[]) => [...b].sort((x, y) => (x.orderKey < y.orderKey ? -1 : x.orderKey > y.orderKey ? 1 : 0));
const q = (id: string) => document.querySelector<HTMLElement>(`[data-b="${id}"]`);
const toEnd = (el: HTMLElement | null) => { if (!el) return; el.focus(); if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } };
const caretAt = (el: HTMLElement, end: boolean) => { const s = getSelection(); return s.isCollapsed && s.anchorOffset === (end ? el.textContent.length : 0); };

function Block({ b, n, ro, here, onInput, onKey, onFocus, onCheck, onGone }) {
  const ref = useRef<any>(null);
  useLayoutEffect(() => { const el = ref.current; if (el && el.textContent !== b.content) el.textContent = b.content; }, [b.content, b.type]);
  if (b.type === 'divider') return <hr className="blk-div" data-b={b.id} tabIndex={0} onKeyDown={e => (e.key === 'Backspace' || e.key === 'Delete') && !ro && (e.preventDefault(), onGone())} />;
  const Tag: any = ({ heading_1: 'h1', heading_2: 'h2', heading_3: 'h3' } as Record<string, string>)[b.type] || 'div';
  return (
    <div className={`blk blk-${b.type} ${b.type === 'callout' ? b.properties?.calloutType || 'info' : ''}`}>
      {b.type === 'bullet_list' && <span className="mark">•</span>}
      {b.type === 'numbered_list' && <span className="mark">{n}.</span>}
      {b.type === 'checklist' && <input type="checkbox" disabled={ro} checked={!!b.properties?.checked} onChange={onCheck} aria-label="Done" />}
      <Tag ref={ref} data-b={b.id} className={`txt ${b.type === 'checklist' && b.properties?.checked ? 'done' : ''}`} data-ph={b.type.startsWith('heading') ? 'Heading' : 'Type / for blocks'}
        contentEditable={ro ? false : 'plaintext-only'} suppressContentEditableWarning spellCheck
        onInput={ro ? undefined : e => onInput(e.currentTarget)} onKeyDown={ro ? undefined : onKey} onFocus={onFocus} />
      {here.map(p => <span key={p.userId} className="who" style={{ background: p.color }}>{p.name.split(' ')[0]}</span>)}
    </div>
  );
}

export default function Editor({ pageId, ws, user, go, dirty, socket }: {
  pageId: string; ws: Workspace; user: UserSummary; go: (p: string) => void; dirty: MutableRefObject<boolean>; socket: Socket;
}) {
  const [page, setPage] = useState<Page | null>(null), [blocks, setBlocks] = useState<BlockT[]>([]), [people, setPeople] = useState<UserPresence[]>([]);
  const [menu, setMenu] = useState<{ id: string; q: string; i: number } | null>(null), [note, setNote] = useState('');
  const [live, setLive] = useState<'Offline' | 'Joining...' | 'Live'>('Offline');
  const [loadError, setLoadError] = useState(''), [loadAttempt, retryLoad] = useState(0);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, BlockDraft>>(new Map());
  const [known] = useState(() => createPageBlocks(pageId, ws.id));
  const focus = useRef<string | null>(null);
  const ro = !ws.role || ws.role === 'guest' || ws.isArchived;

  const apply = (block: BlockT, removed = false) => {
    if (!known.apply(block, removed)) return;
    if (removed) saves.deleted(block.id);
    setBlocks(sort(known.list()));
  };
  const [saves] = useState(() => createBlockDrafts(
    (id, body) => api.patch<BlockT>(`/blocks/${id}`, body),
    apply,
    next => { dirty.current = next.size > 0; setDrafts(next); }
  ));

  useEffect(() => () => { saves.dispose(); dirty.current = false; }, [saves, dirty]);

  const hasDrafts = drafts.size > 0;
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [hasDrafts]);

  useEffect(() => {
    let alive = true, fetchId = 0, joinId = 0;
    const fetchAll = async () => {
      const request = ++fetchId;
      const requestedAt = known.revision;
      try {
        const [loadedPage, snapshot] = await Promise.all([
          api.get<Page>(`/pages/${pageId}`), api.get<BlockT[]>(`/pages/${pageId}/blocks`)
        ]);
        if (!alive || request !== fetchId) return;
        if (loadedPage.workspaceId !== ws.id) throw new Error('This page is in a different workspace.');
        known.reconcile(snapshot, requestedAt).forEach(saves.deleted);
        setBlocks(sort(known.list()));
        setPage(current => current ?? loadedPage);
        setLoadError('');
      } catch (error) {
        if (!alive || request !== fetchId) return;
        if (error.status === 401 || error.status === 403 || error.status === 404) {
          saves.dispose();
          dirty.current = false;
          setDrafts(new Map());
          setPage(null);
        }
        setLoadError(error.message);
      }
    };
    const join = () => {
      const attempt = ++joinId;
      setLive('Joining...');
      socket.timeout(5000).emit('client:join_page', { pageId, workspaceId: ws.id }, (error: Error | null, result?: { ok: boolean }) => {
        if (!alive || attempt !== joinId || !socket.connected) return;
        setLive(!error && result?.ok ? 'Live' : 'Offline');
        if (!error && result?.ok) void fetchAll();
        else setPeople([]);
      });
    };
    const h = {
      'server:presence_sync': (e: { pageId: string; users: UserPresence[] }) => e.pageId === pageId && setPeople(e.users),
      'server:user_joined': (e: { pageId: string; user: UserPresence }) => e.pageId === pageId && setPeople(p => [...p.filter(x => x.userId !== e.user.userId), e.user]),
      'server:user_left': (e: { pageId: string; userId: string }) => e.pageId === pageId && setPeople(p => p.filter(x => x.userId !== e.userId)),
      'server:cursor_moved': (e: { pageId: string; userId: string; blockId: string | null }) => e.pageId === pageId && setPeople(p => p.map(x => x.userId === e.userId ? { ...x, activeBlockId: e.blockId } : x)),
      'server:block_applied': (e: { block: BlockT; opType: BlockOperationType }) => apply(e.block, e.opType === 'delete'),
      'server:permission_revoked': (e: ServerPermissionRevoked) => {
        if (e.workspaceId !== ws.id || (e.pageId && e.pageId !== pageId)) return;
        ++joinId;
        ++fetchId;
        saves.dispose();
        dirty.current = false;
        setPage(null);
        setDrafts(new Map());
        go('/');
      },
      disconnect: () => { ++joinId; setLive('Offline'); setPeople([]); }
    };
    Object.entries(h).forEach(([k, f]) => socket.on(k, f));
    socket.on('connect', join);
    if (socket.connected) join();
    void fetchAll();
    return () => {
      alive = false;
      Object.entries(h).forEach(([k, f]) => socket.off(k, f));
      socket.off('connect', join);
      if (socket.connected) socket.emit('client:leave_page', { pageId });
    };
  }, [pageId, ws.id, socket, loadAttempt]);

  useEffect(() => { if (focus.current) { const el = q(focus.current); if (el) { toEnd(el); focus.current = null; } } }, [blocks, drafts]);

  const add = async (after, type = 'paragraph') => {
    try {
      const nb = await api.post<BlockT>(`/pages/${pageId}/blocks`, { type, content: '', properties: type === 'checklist' ? { checked: false } : {}, ...(after ? { afterBlockId: after } : {}) });
      focus.current = nb.id; apply(nb);
    } catch (e) { setNote(e.message); }
  };
  const remove = async (block: BlockT) => {
    if (drafts.has(block.id)) {
      void saves.flush(block.id);
      setNote('Finish saving or discard the draft before removing this block.');
      return;
    }
    try {
      const { version } = await api.del<{ version: number }>(`/blocks/${block.id}?expectedVersion=${block.version}`);
      apply({ ...block, version }, true);
      setNote('');
    } catch (e) { if (e.details?.currentBlock) apply(e.details.currentBlock); setNote(e.message); }
  };
  const pick = (block: BlockT, type: BlockT['type']) => {
    setMenu(null); const el = q(block.id); if (el) el.textContent = '';
    saves.edit(block, { type, content: '', properties: type === 'checklist' ? { checked: false } : {} });
    if (type === 'divider') add(block.id); else focus.current = block.id;
  };
  const items = m => TYPES.filter(([t, l]) => `${l} ${t}`.toLowerCase().includes(m.q));
  const onInput = (b: BlockT, el: HTMLElement) => {
    const t = el.textContent;
    if (t.startsWith('/')) { setMenu({ id: b.id, q: t.slice(1).toLowerCase(), i: 0 }); return; }
    if (menu) setMenu(null);
    saves.edit(b, { content: t }, 500);
  };
  const displayed = hasDrafts ? sort([...blocks.filter(block => !drafts.has(block.id)), ...[...drafts.values()].map(blockWithDraft)]) : blocks;
  const onKey = (e, b, i) => {
    const el = e.currentTarget, t = el.textContent;
    if (menu?.id === b.id) {
      const list = items(menu);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, i: (menu.i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % Math.max(list.length, 1) }); return; }
      if (e.key === 'Enter') { e.preventDefault(); if (list[menu.i]) pick(b, list[menu.i][0]); return; }
      if (e.key === 'Escape') { setMenu(null); el.textContent = b.content; return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && b.type !== 'code_block') {
      e.preventDefault();
      if (LISTY.includes(b.type) && !t) { focus.current = b.id; saves.edit(b, { type: 'paragraph', properties: {} }); return; }
      void saves.flush(b.id); add(b.id, LISTY.includes(b.type) ? b.type : 'paragraph');
    } else if (e.key === 'Backspace' && !t && displayed.length > 1) {
      e.preventDefault(); if (!drafts.has(b.id)) focus.current = (displayed[i - 1] || displayed[1]).id; void remove(b);
    } else if (e.key === 'ArrowUp' && caretAt(el, false) && displayed[i - 1]) { e.preventDefault(); toEnd(q(displayed[i - 1].id)); }
    else if (e.key === 'ArrowDown' && caretAt(el, true) && displayed[i + 1]) { e.preventDefault(); q(displayed[i + 1].id)?.focus(); }
  };
  const saveTitle = () => { const v = page.title.trim(); if (v && !ro) api.patch(`/pages/${pageId}`, { title: v }).catch(e => setNote(e.message)); };
  const trash = () => api.del(`/pages/${pageId}`).then(() => go('/')).catch(e => setNote(e.message));

  const retry = () => { setLoadError(''); retryLoad(n => n + 1); };
  if (!page) return <div className="doc">{loadError
    ? <><p className="err" role="alert">{loadError}</p><button className="btn ghost" onClick={retry}>Retry page</button></>
    : <p className="empty" role="status">Loading page...</p>}</div>;
  let n = 0;
  return (<>
    <header className="topbar">
      <span className="crumb">{ws.name} / <b>{page.title}</b></span>
      <span className="saved" aria-live="polite">{blockSaveStatus(drafts)}</span>
      <span className="presence"><span className={live === 'Live' ? 'live' : 'off'}>{live}</span>
        {people.map(p => <span key={p.userId} className="av" style={{ background: p.color }} title={p.name + (p.userId === user.id ? ' (you)' : '')}>{p.name[0]}</span>)}</span>
      {!ro && <button className="btn ghost" disabled={hasDrafts} onClick={trash}>Move to trash</button>}
    </header>
    <article className="doc">
      <input className="title" value={page.title} readOnly={ro} aria-label="Page title" onChange={e => setPage({ ...page, title: e.target.value })} onBlur={saveTitle} />
      {loadError && <><p className="err" role="alert">Could not refresh this page. {loadError}</p><button className="btn ghost" onClick={retry}>Retry page</button></>}
      {note && <p className="err" role="alert">{note}</p>}
      {displayed.map((b, i) => {
        const draft = drafts.get(b.id);
        const issue = draft?.issue;
        const latest = issue === 'conflict' ? blocks.find(block => block.id === b.id) : undefined;
        n = b.type === 'numbered_list' ? n + 1 : 0;
        return (<div key={b.id} className="row">
          <Block b={b} n={n} ro={ro || issue === 'deleted'} here={people.filter(p => p.activeBlockId === b.id && p.userId !== user.id)}
            onInput={el => onInput(b, el)} onKey={e => onKey(e, b, i)}
            onFocus={() => { if (live === 'Live') socket.volatile.emit('client:cursor_move', { pageId, blockId: b.id, cursorOffset: 0 }); }}
            onCheck={() => saves.edit(b, { properties: { ...b.properties, checked: !b.properties?.checked } })} onGone={() => remove(b)} />
          {menu?.id === b.id && !ro && issue !== 'deleted' && <ul className="menu" role="listbox">{items(menu).map(([t, l], j) => <li key={t} role="option" aria-selected={j === menu.i} className={j === menu.i ? 'on' : ''} onMouseDown={e => { e.preventDefault(); pick(b, t); }}>{l}</li>)}{!items(menu).length && <li className="dim">No blocks match</li>}</ul>}
          {issue && <div className="save-issue">
            <p role="alert">{issue === 'conflict' ? 'This block changed elsewhere. Your draft is still here.'
              : issue === 'deleted' ? 'This block was removed. Copy your draft before dismissing it.'
              : `Could not save this block. ${draft?.message || 'Try again.'}`}</p>
            {latest && <><strong>Current saved version</strong><p className="server-block">{latest.content || '(empty block)'}</p></>}
            <div className="save-actions">
              {!ro && issue === 'failed' && <button className="btn dark" onClick={() => saves.retry(b.id)}>Retry save</button>}
              {!ro && latest && <button className="btn dark" onClick={() => saves.retry(b.id, latest)}>Apply my draft</button>}
              <button className="btn ghost" onClick={() => saves.discard(b.id)}>{latest ? 'Use saved version' : 'Discard draft'}</button>
            </div>
          </div>}
        </div>);
      })}
      {!ro && (blocks.length
        ? <div className="tail" onClick={() => blocks.at(-1).content || blocks.at(-1).type !== 'paragraph' ? add(blocks.at(-1).id) : toEnd(q(blocks.at(-1).id))} />
        : <button className="start" onClick={() => add(null)}>Click here to start writing</button>)}
    </article>
  </>);
}
