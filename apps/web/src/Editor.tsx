import { useEffect, useRef, useState } from 'react';
import type { Block as BlockT, Page, UserPresence, UserSummary, Workspace } from '@conote/contracts';
import { api, getSocket, YJS_WS_URL } from './api';
import { YjsEditor, type YjsPresenceUser } from './yjs-editor';

const TYPES = [['paragraph', 'Text'], ['heading_1', 'Heading 1'], ['heading_2', 'Heading 2'], ['heading_3', 'Heading 3'], ['bullet_list', 'Bulleted list'], ['numbered_list', 'Numbered list'], ['checklist', 'To-do'], ['code_block', 'Code'], ['quote', 'Quote'], ['callout', 'Callout'], ['divider', 'Divider']];
const LISTY = ['bullet_list', 'numbered_list', 'checklist'];
const sort = (b: BlockT[]) => [...b].sort((x, y) => (x.orderKey < y.orderKey ? -1 : x.orderKey > y.orderKey ? 1 : 0));
const q = (id: string) => document.querySelector<HTMLElement>(`[data-b="${id}"]`);
const toEnd = (el: HTMLElement | null) => { if (!el) return; el.focus(); if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } };
const caretAt = (el: HTMLElement, end: boolean) => { const s = getSelection(); return s.isCollapsed && s.anchorOffset === (end ? el.textContent.length : 0); };

function Block({ b, n, ro, here, onInput, onKey, onFocus, onCheck, onGone }) {
  const ref = useRef<any>(null);
  useEffect(() => { const el = ref.current; if (el && el.textContent !== b.content && document.activeElement !== el) el.textContent = b.content; }, [b.content, b.type]);
  if (b.type === 'divider') return <hr className="blk-div" data-b={b.id} tabIndex={0} onKeyDown={e => (e.key === 'Backspace' || e.key === 'Delete') && !ro && (e.preventDefault(), onGone())} />;
  const Tag: any = ({ heading_1: 'h1', heading_2: 'h2', heading_3: 'h3' } as Record<string, string>)[b.type] || 'div';
  return (
    <div className={`blk blk-${b.type} ${b.type === 'callout' ? b.properties?.calloutType || 'info' : ''}`}>
      {b.type === 'bullet_list' && <span className="mark">•</span>}
      {b.type === 'numbered_list' && <span className="mark">{n}.</span>}
      {b.type === 'checklist' && <input type="checkbox" disabled={ro} checked={!!b.properties?.checked} onChange={onCheck} aria-label="Done" />}
      <Tag ref={ref} data-b={b.id} className={`txt ${b.type === 'checklist' && b.properties?.checked ? 'done' : ''}`} data-ph={b.type.startsWith('heading') ? 'Heading' : 'Type / for blocks'}
        contentEditable={ro ? false : 'plaintext-only'} suppressContentEditableWarning spellCheck
        onInput={e => onInput(e.currentTarget)} onKeyDown={onKey} onFocus={onFocus} />
      {here.map(p => <span key={p.userId} className="who" style={{ background: p.color }}>{p.name.split(' ')[0]}</span>)}
    </div>
  );
}

export default function Editor({ pageId, ws, user, go }: { pageId: string; ws: Workspace; user: UserSummary; go: (p: string) => void }) {
  const [page, setPage] = useState<Page | null>(null), [blocks, setBlocks] = useState<BlockT[]>([]), [people, setPeople] = useState<UserPresence[]>([]);
  const [yjsCursors, setYjsCursors] = useState<YjsPresenceUser[]>([]);
  const [menu, setMenu] = useState<{ id: string; q: string; i: number } | null>(null), [note, setNote] = useState(''), [live, setLive] = useState(false);
  const ver = useRef<Record<string, number>>({}), focus = useRef<string | null>(null), timers = useRef<Record<string, { t: any; run: () => void }>>({}), chain = useRef<Record<string, Promise<void>>>({});
  const yjsRef = useRef<YjsEditor | null>(null);
  const ro = ws.role === 'guest';

  const apply = e => {
    if (e.block.pageId && e.block.pageId !== pageId) return;
    if (e.opType === 'delete') { delete ver.current[e.block.id]; setBlocks(b => b.filter(x => x.id !== e.block.id)); return; }
    if ((ver.current[e.block.id] || 0) > e.block.version) return;
    ver.current[e.block.id] = e.block.version;
    setBlocks(b => { const i = b.findIndex(x => x.id === e.block.id); if (i < 0) return sort([...b, e.block]); const n = [...b]; n[i] = e.block; return sort(n); });
  };

  useEffect(() => {
    let alive = true; ver.current = {};
    const fetchAll = () => Promise.all([api.get(`/pages/${pageId}`), api.get(`/pages/${pageId}/blocks`)]).then(([p, b]) => {
      if (!alive) return; setPage(p); b.forEach(x => (ver.current[x.id] = x.version)); setBlocks(sort(b));
    }).catch(e => alive && setNote(e.message));
    fetchAll();
    const s = getSocket(); if (!s) return () => { alive = false; };
    const join = () => { setLive(true); s.emit('client:join_page', { pageId, workspaceId: ws.id }); };
    const onConnect = () => { join(); fetchAll(); };
    const h = {
      'server:presence_sync': e => e.pageId === pageId && setPeople(e.users),
      'server:user_joined': e => setPeople(p => [...p.filter(x => x.userId !== e.user.userId), e.user]),
      'server:user_left': e => setPeople(p => p.filter(x => x.userId !== (e.userId || e.user?.userId))),
      'server:cursor_moved': e => setPeople(p => p.map(x => (x.userId === e.userId ? { ...x, activeBlockId: e.blockId } : x))),
      'server:block_applied': apply,
      'server:permission_revoked': () => go('/'),
      disconnect: () => setLive(false)
    };
    Object.entries(h).forEach(([k, f]) => s.on(k, f)); s.on('connect', onConnect);
    if (s.connected) join();
    return () => {
      alive = false;
      Object.values(timers.current).forEach(t => { clearTimeout(t.t); t.run(); });
      s.emit('client:leave_page', { pageId });
      Object.entries(h).forEach(([k, f]) => s.off(k, f)); s.off('connect', onConnect);
    };
  }, [pageId, ws.id]);

  useEffect(() => {
    const colors = ['#9f351f', '#315d4a', '#7c4dff', '#b45309', '#0369a1'];
    const colorIndex = Math.abs(user.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)) % colors.length;
    const client = new YjsEditor({
      docId: pageId,
      wsUrl: YJS_WS_URL,
      userId: user.id,
      userName: user.fullName,
      userColor: user.color || colors[colorIndex],
      onAwarenessChange: setYjsCursors
    });
    yjsRef.current = client;
    return () => {
      client.dispose();
      yjsRef.current = null;
    };
  }, [pageId, user.id, user.fullName, user.color]);

  useEffect(() => { if (focus.current) { const el = q(focus.current); if (el) { toEnd(el); focus.current = null; } } }, [blocks]);

  const patch = (id, body) => {
    setNote('Saving…');
    chain.current[id] = (chain.current[id] || Promise.resolve()).then(async () => {
      for (let k = 0; k < 2; k++) {
        try { const nb = await api.patch(`/blocks/${id}`, { expectedVersion: ver.current[id], ...body }); apply({ block: nb }); setNote('All changes saved'); return; }
        catch (e) { if (e.code === 'VERSION_CONFLICT' && e.details?.currentBlock) { apply({ block: e.details.currentBlock }); continue; } setNote(e.message); return; }
      }
    });
  };
  const typing = (id, text) => {
    clearTimeout(timers.current[id]?.t);
    const run = () => { delete timers.current[id]; patch(id, { content: text }); };
    timers.current[id] = { t: setTimeout(run, 500), run }; setNote('Editing…');
  };
  const flush = id => { const x = timers.current[id]; if (x) { clearTimeout(x.t); x.run(); } };
  const add = async (after, type = 'paragraph') => {
    try {
      const nb = await api.post(`/pages/${pageId}/blocks`, { type, content: '', properties: type === 'checklist' ? { checked: false } : {}, ...(after ? { afterBlockId: after } : {}) });
      focus.current = nb.id; apply({ block: nb });
    } catch (e) { setNote(e.message); }
  };
  const remove = async id => {
    clearTimeout(timers.current[id]?.t); delete timers.current[id];
    try { await api.del(`/blocks/${id}?expectedVersion=${ver.current[id]}`); apply({ opType: 'delete', block: { id } }); }
    catch (e) { if (e.details?.currentBlock) apply({ block: e.details.currentBlock }); setNote(e.message); }
  };
  const pick = (id, type) => {
    setMenu(null); const el = q(id); if (el) el.textContent = '';
    patch(id, { type, content: '', properties: type === 'checklist' ? { checked: false } : {} });
    if (type === 'divider') add(id); else focus.current = id;
  };
  const items = m => TYPES.filter(([t, l]) => `${l} ${t}`.toLowerCase().includes(m.q));
  const onInput = (b, el) => {
    const t = el.textContent;
    if (t.startsWith('/')) { setMenu({ id: b.id, q: t.slice(1).toLowerCase(), i: 0 }); return; }
    if (menu) setMenu(null);
    typing(b.id, t);
  };
  const onKey = (e, b, i) => {
    const el = e.currentTarget, t = el.textContent;
    if (menu?.id === b.id) {
      const list = items(menu);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, i: (menu.i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % Math.max(list.length, 1) }); return; }
      if (e.key === 'Enter') { e.preventDefault(); if (list[menu.i]) pick(b.id, list[menu.i][0]); return; }
      if (e.key === 'Escape') { setMenu(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && b.type !== 'code_block') {
      e.preventDefault();
      if (LISTY.includes(b.type) && !t) { focus.current = b.id; patch(b.id, { type: 'paragraph', properties: {} }); return; }
      flush(b.id); add(b.id, LISTY.includes(b.type) ? b.type : 'paragraph');
    } else if (e.key === 'Backspace' && !t && blocks.length > 1) {
      e.preventDefault(); focus.current = (blocks[i - 1] || blocks[1]).id; remove(b.id);
    } else if (e.key === 'ArrowUp' && caretAt(el, false) && blocks[i - 1]) { e.preventDefault(); toEnd(q(blocks[i - 1].id)); }
    else if (e.key === 'ArrowDown' && caretAt(el, true) && blocks[i + 1]) { e.preventDefault(); q(blocks[i + 1].id)?.focus(); }
  };
  const saveTitle = () => { const v = page.title.trim(); if (v) api.patch(`/pages/${pageId}`, { title: v }).catch(e => setNote(e.message)); };
  const trash = () => api.del(`/pages/${pageId}`).then(() => go('/')).catch(e => setNote(e.message));

  if (!page) return <div className="doc"><p className="empty">{note || 'Loading page…'}</p></div>;
  let n = 0;
  return (<>
    <header className="topbar">
      <span className="crumb">{ws.name} / <b>{page.title}</b></span>
      <span className="saved" aria-live="polite">{note}</span>
      <span className="presence"><span className={live ? 'live' : 'off'}>{live ? 'Live' : 'Offline'}</span>
        {people.map(p => <span key={p.userId} className="av" style={{ background: p.color }} title={p.name + (p.userId === user.id ? ' (you)' : '')}>{p.name[0]}</span>)}</span>
      {!ro && <button className="btn ghost" onClick={trash}>Move to trash</button>}
    </header>
    <article
      className="doc"
      onMouseMove={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        yjsRef.current?.setCursorPosition(e.clientX - rect.left, e.clientY - rect.top);
      }}
    >
      {yjsCursors
        .filter(c => c.cursor && c.userId !== user.id)
        .map(c => (
          <div
            key={c.clientId}
            className="yjs-cursor"
            style={{ left: c.cursor!.x, top: c.cursor!.y, borderColor: c.color }}
          >
            <span className="yjs-cursor-label" style={{ background: c.color }}>{c.name.split(' ')[0]}</span>
          </div>
        ))}
      <input className="title" value={page.title} readOnly={ro} aria-label="Page title" onChange={e => setPage({ ...page, title: e.target.value })} onBlur={saveTitle} />
      {blocks.map((b, i) => {
        n = b.type === 'numbered_list' ? n + 1 : 0;
        return (<div key={b.id} className="row">
          <Block b={b} n={n} ro={ro} here={people.filter(p => p.activeBlockId === b.id && p.userId !== user.id)}
            onInput={el => onInput(b, el)} onKey={e => onKey(e, b, i)}
            onFocus={() => {
              getSocket()?.emit('client:cursor_move', { pageId, blockId: b.id, cursorOffset: 0 });
              yjsRef.current?.setActiveBlock(b.id);
            }}
            onCheck={() => patch(b.id, { properties: { ...b.properties, checked: !b.properties?.checked } })} onGone={() => remove(b.id)} />
          {menu?.id === b.id && <ul className="menu" role="listbox">{items(menu).map(([t, l], j) => <li key={t} role="option" aria-selected={j === menu.i} className={j === menu.i ? 'on' : ''} onMouseDown={e => { e.preventDefault(); pick(b.id, t); }}>{l}</li>)}{!items(menu).length && <li className="dim">No blocks match</li>}</ul>}
        </div>);
      })}
      {!ro && (blocks.length
        ? <div className="tail" onClick={() => blocks.at(-1).content || blocks.at(-1).type !== 'paragraph' ? add(blocks.at(-1).id) : toEnd(q(blocks.at(-1).id))} />
        : <button className="start" onClick={() => add(null)}>Click here to start writing</button>)}
    </article>
  </>);
}
