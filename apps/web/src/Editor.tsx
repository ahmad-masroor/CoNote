import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import type { Block as BlockT, BlockOperationType, Page, PageBlockEditingCapabilities, ServerPermissionRevoked, UserPresence, UserSummary, Workspace, YjsTicketResponse } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api, YJS_WS_URL } from './api';
import { useToast } from './appShell';
import CommentsPanel, { readCommentDeepLink } from './CommentsPanel';
import PageMenu from './PageMenu';
import { safeWebImageUrl } from './pageDisplay';
import VersionHistoryDialog from './VersionHistory';
import { legacyEditable, blockSaveStatus, blockWithDraft, createBlockDrafts, type BlockDraft } from './blockDrafts';
import { expectedEditorLength, readEditorText } from './editorText';
import { createPageBlocks } from './pageBlocks';
import { YjsEditor, type YjsPresenceUser } from './yjs-editor';
import { extractTakeaways, formatTakeaways } from './takeaways';
import { readPageDisplayPreferences, writePageDisplayPreferences, type PageDisplayPreferences } from './pageDisplayPreferences';
import PageBreadcrumbs from './PageBreadcrumbs';
import PageProvenance from './PageProvenance';
const RichNoteEditor = lazy(() => import('./RichNoteEditor'));

const TYPES: [BlockT['type'], string][] = [['paragraph', 'Text'], ['heading_1', 'Heading 1'], ['heading_2', 'Heading 2'], ['heading_3', 'Heading 3'], ['bullet_list', 'Bulleted list'], ['numbered_list', 'Numbered list'], ['checklist', 'To-do'], ['code_block', 'Code'], ['quote', 'Quote'], ['callout', 'Callout'], ['divider', 'Divider']];
const LISTY = ['bullet_list', 'numbered_list', 'checklist'];
const sort = (b: BlockT[]) => [...b].sort((x, y) => (x.orderKey < y.orderKey ? -1 : x.orderKey > y.orderKey ? 1 : 0));
const menuId = (id: string) => `block-types-${id}`;
const optionId = (id: string, type: BlockT['type']) => `${menuId(id)}-${type}`;
const items = (query: string) => TYPES.filter(([type, label]) => `${label} ${type}`.toLowerCase().includes(query));
const composingKey = (event: KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

function caretAtEnd(el: HTMLElement) {
  const selection = getSelection();
  if (!selection?.isCollapsed || !el.contains(selection.anchorNode)) return false;
  const tail = selection.getRangeAt(0).cloneRange();
  tail.setEnd(el, el.childNodes.length);
  return !tail.toString();
}

function Block({ b, n, ro, composing, here, menuOpen, activeOption, onInput, onKey, onFocus, onDismiss, onCompose, onCommit, onCheck }) {
  const ref = useRef<HTMLElement>(null);
  const expectedLength = useRef<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || composing || readEditorText(el) === b.content) return;
    el.textContent = b.content;
    if (b.content.endsWith('\n')) el.append(document.createElement('br'));
  }, [b.content, b.type, composing]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || ro) return;
    const beforeInput = (event: InputEvent) => { expectedLength.current = expectedEditorLength(el, event); };
    el.addEventListener('beforeinput', beforeInput);
    return () => { el.removeEventListener('beforeinput', beforeInput); expectedLength.current = undefined; };
  }, [b.type, ro]);
  if (b.type === 'divider') return <hr className="blk-div" data-b={b.id} tabIndex={ro ? undefined : 0} onFocus={onFocus} onKeyDown={ro ? undefined : onKey}
    aria-keyshortcuts={ro ? undefined : 'Control+Enter Meta+Enter'} />;
  const Tag = ({ heading_1: 'h1', heading_2: 'h2', heading_3: 'h3' } as const)[b.type] || 'div';
  const textbox = !ro && Tag === 'div';
  return (
    <div className={`blk blk-${b.type} ${b.type === 'callout' ? b.properties?.calloutType || 'info' : ''}`}>
      {b.type === 'bullet_list' && <span className="mark">•</span>}
      {b.type === 'numbered_list' && <span className="mark">{n}.</span>}
      {b.type === 'checklist' && <input type="checkbox" disabled={ro} checked={!!b.properties?.checked} onChange={onCheck} aria-label="Done" />}
      <Tag ref={ref} data-b={b.id} className={`txt ${b.type === 'checklist' && b.properties?.checked ? 'done' : ''}`} data-ph={b.type.startsWith('heading') ? 'Heading' : b.type === 'paragraph' ? 'Type / for blocks' : 'Type here'}
        contentEditable={ro ? false : 'plaintext-only'} suppressContentEditableWarning spellCheck
        role={textbox ? 'textbox' : undefined} aria-label={textbox ? `${TYPES.find(([type]) => type === b.type)?.[1]} block` : undefined} aria-multiline={textbox || undefined}
        aria-controls={menuOpen ? menuId(b.id) : undefined} aria-activedescendant={activeOption} aria-autocomplete={!ro && b.type === 'paragraph' ? 'list' : undefined}
        aria-keyshortcuts={ro ? undefined : 'Control+Enter Meta+Enter'}
        onInput={ro ? undefined : e => {
          const length = expectedLength.current;
          expectedLength.current = undefined;
          onInput(e.currentTarget, e.nativeEvent as InputEvent, length);
        }} onKeyDown={ro ? undefined : onKey} onFocus={onFocus} onBlur={onDismiss} onPointerDown={onDismiss}
        onCompositionStart={ro ? undefined : e => onCompose(e.currentTarget)} onCompositionEnd={e => onCommit(e.currentTarget)} />
      {here.map(p => <span key={p.userId} className="who" style={{ borderInlineStartColor: p.color }}>{p.name.split(' ')[0]}</span>)}
    </div>
  );
}

export type EditorProps = {
  pageId: string; ws: Workspace; user: UserSummary; go: (p: string) => void; dirty: MutableRefObject<boolean>; socket: Socket;
  pageTrail?: { id: string; title: string }[]; pageSiblings?: { id: string; title: string }[];
  rowTitle?: string;
  commentCount?: number; onCommentCountChange?: (pageId: string, count: number) => void;
};

function YjsCursorOverlay({ pageId, user }: { pageId: string; user: UserSummary }) {
  const [cursors, setCursors] = useState<YjsPresenceUser[]>([]);
  const yjsRef = useRef<YjsEditor | null>(null);

  useEffect(() => {
    if (typeof WebSocket === 'undefined' || import.meta.env.MODE === 'test') return;
    const colors = ['#9f351f', '#315d4a', '#7c4dff', '#b45309', '#0369a1'];
    const colorIndex = Math.abs(user.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)) % colors.length;
    const client = new YjsEditor({
      docId: pageId,
      wsUrl: YJS_WS_URL,
      getTicket: async () => {
        const session = await api.post<YjsTicketResponse>(`/pages/${pageId}/yjs-ticket`);
        return session.ticket;
      },
      userId: user.id,
      userName: user.fullName,
      userColor: user.color || colors[colorIndex],
      onAwarenessChange: setCursors
    });
    yjsRef.current = client;

    const onMouseMove = (event: MouseEvent) => {
      client.setCursorPosition(event.clientX, event.clientY);
    };
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      client.dispose();
      yjsRef.current = null;
    };
  }, [pageId, user.id, user.fullName, user.color]);

  return (
    <>
      {cursors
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
    </>
  );
}

export default function Editor(props: EditorProps) {
  const [mode, setMode] = useState<'loading' | 'plain' | 'rich' | 'error'>('loading');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    api.get<PageBlockEditingCapabilities>(`/pages/${props.pageId}/blocks/capabilities`).then(
      result => { if (alive) setMode(result.atomicEdits ? 'rich' : 'plain'); },
      () => { if (alive) setMode('error'); }
    );
    return () => { alive = false; };
  }, [props.pageId, attempt]);

  if (mode === 'rich') return <><YjsCursorOverlay pageId={props.pageId} user={props.user} /><Suspense fallback={<div className="doc"><p role="status" className="empty">Loading editor...</p></div>}><RichNoteEditor {...props} /></Suspense></>;
  if (mode === 'plain') return <><YjsCursorOverlay pageId={props.pageId} user={props.user} /><LegacyEditor {...props} /></>;
  return <div className="doc">{mode === 'error'
    ? <><p role="alert">Could not open this note.</p><button className="btn ghost" onClick={() => { setMode('loading'); retry(n => n + 1); }}>Retry page</button></>
    : <p role="status" className="empty">Loading page...</p>}</div>;
}

function LegacyEditor({ pageId, rowTitle, ws, user, go, dirty, socket, pageTrail, pageSiblings, commentCount, onCommentCountChange }: EditorProps) {
  const [page, setPage] = useState<Page | null>(null), [blocks, setBlocks] = useState<BlockT[]>([]), [people, setPeople] = useState<UserPresence[]>([]);
  const [displayPreferences, setDisplayPreferences] = useState<PageDisplayPreferences>(() => readPageDisplayPreferences(user.id, pageId));
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentBlockId, setCommentBlockId] = useState<string | null>(null);
  const [deepLinkComment, setDeepLinkComment] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const notify = useToast();
  const reloadPage = useRef<(() => void) | null>(null);
  const [menu, setMenu] = useState<{ id: string; q: string; i: number } | null>(null), [note, setNote] = useState('');
  const [live, setLive] = useState<'Offline' | 'Joining...' | 'Live'>('Offline');
  const [loadError, setLoadError] = useState(''), [loadAttempt, retryLoad] = useState(0);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, BlockDraft>>(new Map());
  const [composingBlock, setComposingBlock] = useState<BlockT | null>(null);
  const [adding, setAdding] = useState(false);
  const [takeawaysBusy, setTakeawaysBusy] = useState(false);
  const [known] = useState(() => createPageBlocks(pageId, ws.id));
  const composing = useRef<BlockT | null>(null);
  const doc = useRef<HTMLElement>(null);
  const focus = useRef<{ id: string; from: Element | null } | null>(null);
  const ro = !ws.role || ws.role === 'guest' || ws.isArchived;
  const coverImage = safeWebImageUrl(page?.coverUrl);
  const updateDisplayPreferences = (next: PageDisplayPreferences) => {
    setDisplayPreferences(next);
    writePageDisplayPreferences(user.id, pageId, next);
  };

  useEffect(() => {
    const onPageUpdated = (event: { page?: Page }) => {
      if (event.page?.id === pageId) setPage(current => current ? { ...current, ...event.page } : current);
    };
    socket.on('server:page_updated', onPageUpdated);
    return () => { socket.off('server:page_updated', onPageUpdated); };
  }, [pageId, socket]);

  const apply = (block: BlockT, removed = false) => {
    if (!known.apply(block, removed)) return;
    if (removed) saves.deleted(block.id);
    setBlocks(sort(known.list()));
  };

  const createTakeaways = async () => {
    if (ro || takeawaysBusy || drafts.size || composingBlock) return;
    setTakeawaysBusy(true);
    try {
      const content = formatTakeaways(extractTakeaways(blocks.map(block => block.content).join('\n')));
      if (!content.includes('\n• ')) { setNote('Add a few complete sentences before creating key takeaways.'); return; }
      const created = await api.post<BlockT>(`/pages/${pageId}/blocks`, { type: 'callout', content, properties: { calloutType: 'info' } });
      apply(created);
      notify('Key takeaways added as a callout.');
    } catch (error) { setNote(error.message); }
    finally { setTakeawaysBusy(false); }
  };
  const [saves] = useState(() => createBlockDrafts(
    (id, body) => api.patch<BlockT>(`/blocks/${id}`, body),
    apply,
    next => { dirty.current = next.size > 0 || !!composing.current; setDrafts(next); }
  ));

  useEffect(() => () => { saves.dispose(); dirty.current = false; }, [saves, dirty]);

  const hasDrafts = drafts.size > 0;
  const unsaved = hasDrafts || !!composingBlock;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);

  useLayoutEffect(() => {
    if ((!ro && page) || !composing.current) return;
    composing.current = null;
    setComposingBlock(null);
    dirty.current = hasDrafts;
  }, [ro, page, hasDrafts, dirty]);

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
    reloadPage.current = () => { void fetchAll(); };
    const h = {
      'server:presence_sync': (e: { pageId: string; users: UserPresence[] }) => e.pageId === pageId && setPeople(e.users),
      'server:user_joined': (e: { pageId: string; user: UserPresence }) => e.pageId === pageId && setPeople(p => [...p.filter(x => x.userId !== e.user.userId), e.user]),
      'server:user_left': (e: { pageId: string; userId: string }) => e.pageId === pageId && setPeople(p => p.filter(x => x.userId !== e.userId)),
      'server:cursor_moved': (e: { pageId: string; userId: string; blockId: string | null }) => e.pageId === pageId && setPeople(p => p.map(x => x.userId === e.userId ? { ...x, activeBlockId: e.blockId } : x)),
      'server:block_applied': (e: { block: BlockT; opType: BlockOperationType }) => apply(e.block, e.opType === 'delete'),
      'server:version_restored': (e: { pageId: string; versionNumber: number; actorId?: string }) => {
        if (e.pageId !== pageId) return;
        if (e.actorId !== user.id) {
          notify(
            dirty.current
              ? `A collaborator restored this page to version #${e.versionNumber}. Your unsaved drafts are still here and may conflict when saved.`
              : `A collaborator restored this page to version #${e.versionNumber}.`
          );
        }
        void fetchAll();
      },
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
      reloadPage.current = null;
      Object.entries(h).forEach(([k, f]) => socket.off(k, f));
      socket.off('connect', join);
      if (socket.connected) socket.emit('client:leave_page', { pageId });
    };
  }, [pageId, ws.id, socket, loadAttempt]);

  useLayoutEffect(() => {
    const request = focus.current;
    if (!request) return;
    focus.current = null;
    const active = document.activeElement;
    if (composing.current || (active !== request.from && (request.from?.isConnected || active !== document.body))) return;
    const el = doc.current?.querySelector<HTMLElement>(`[data-b="${CSS.escape(request.id)}"]`);
    if (!el || el === active) return;
    el.focus();
    if (!el.isContentEditable) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, [blocks, drafts, adding]);

  useEffect(() => {
    const syncDeepLink = () => {
      const link = readCommentDeepLink();
      if (!link.blockId && !link.commentId) return;
      setCommentsOpen(true);
      if (link.blockId) setCommentBlockId(link.blockId);
      if (link.commentId) setDeepLinkComment(link.commentId);
    };
    syncDeepLink();
    addEventListener('hashchange', syncDeepLink);
    return () => removeEventListener('hashchange', syncDeepLink);
  }, [pageId]);

  function focusBlock(blockId: string) {
    setCommentBlockId(blockId);
    const element = doc.current?.querySelector<HTMLElement>(`[data-b="${CSS.escape(blockId)}"]`);
    if (!element) return;
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    element.classList.add('block-flash');
    setTimeout(() => element.classList.remove('block-flash'), 1500);
  }

  const add = async (after: string | null, type: BlockT['type'] = 'paragraph') => {
    if (ro || adding || composing.current) return;
    const from = document.activeElement;
    const selection = getSelection();
    const anchor = (from as HTMLElement | null)?.isContentEditable ? selection?.anchorNode : null;
    const offset = selection?.anchorOffset;
    setAdding(true);
    try {
      const nb = await api.post<BlockT>(`/pages/${pageId}/blocks`, { type, content: '', properties: type === 'checklist' ? { checked: false } : {}, ...(after ? { afterBlockId: after } : {}) });
      if (document.activeElement === from && (!anchor || (selection?.isCollapsed && selection.anchorNode === anchor && selection.anchorOffset === offset))) {
        focus.current = { id: nb.id, from };
      }
      apply(nb);
      setNote('');
    } catch (e) { setNote(e.message); }
    finally { setAdding(false); }
  };
  const remove = async (block: BlockT, el: HTMLElement, next?: BlockT) => {
    if (!legacyEditable(block)) return;
    if (drafts.has(block.id)) {
      void saves.flush(block.id);
      setNote('Finish saving or discard the draft before removing this block.');
      return;
    }
    try {
      const { version } = await api.del<{ version: number }>(`/blocks/${block.id}?expectedVersion=${block.version}`);
      if (next) focus.current = { id: next.id, from: el };
      apply({ ...block, version }, true);
      setNote('');
    } catch (e) { if (e.details?.currentBlock) apply(e.details.currentBlock); setNote(e.message); }
  };
  const pick = (block: BlockT, type: BlockT['type']) => {
    if (ro || composing.current || menu?.id !== block.id) return;
    const el = doc.current?.querySelector<HTMLElement>(`[data-b="${CSS.escape(block.id)}"]`);
    if (!el || !caretAtEnd(el) || readEditorText(el).toLowerCase() !== `/${menu.q}`) return;
    setMenu(null);
    focus.current = { id: block.id, from: el };
    saves.edit(block, { type, content: '', properties: type === 'checklist' ? { checked: false } : {} });
  };
  const dismiss = (id: string) => setMenu(current => current?.id === id ? null : current);
  const onInput = (b: BlockT, el: HTMLElement, event: InputEvent, expectedLength?: number) => {
    if (composing.current?.id === b.id || event.isComposing) return;
    const text = readEditorText(el, expectedLength);
    if (text !== b.content) saves.edit(b, { content: text }, 500);
    const opens = event.inputType === 'insertText' && event.data === '/' && text === '/';
    const editsQuery = menu?.id === b.id && (event.inputType === 'insertText' || /^delete(?:Content|Word)/.test(event.inputType));
    if (b.type === 'paragraph' && (opens || editsQuery) && /^\/[^/\n]*$/.test(text) && caretAtEnd(el)) {
      setMenu({ id: b.id, q: text.slice(1).toLowerCase(), i: 0 });
    } else dismiss(b.id);
  };
  const onCompose = (b: BlockT, el: HTMLElement) => {
    const start = { ...b, content: readEditorText(el) };
    composing.current = start;
    setComposingBlock(start);
    dirty.current = true;
    setMenu(null);
  };
  const onCommit = (b: BlockT, el: HTMLElement) => {
    const start = composing.current;
    if (start?.id !== b.id) return;
    composing.current = null;
    setComposingBlock(null);
    dirty.current = hasDrafts;
    const content = readEditorText(el);
    if (ro || content === start.content || content === b.content) return;
    const latest = known.list().find(block => block.id === b.id);
    // Reuse a newer acknowledgement only if it still represents the text the IME started with.
    saves.edit(latest?.content === start.content && latest.type === start.type ? latest : start, { content }, 500);
    if (!latest) saves.deleted(b.id);
  };
  let displayed = hasDrafts ? sort([...blocks.filter(block => !drafts.has(block.id)), ...[...drafts.values()].map(blockWithDraft)]) : blocks;
  if (composingBlock && !displayed.some(block => block.id === composingBlock.id)) displayed = sort([...displayed, composingBlock]);
  const onKey = (e: KeyboardEvent<HTMLElement>, b: BlockT, i: number) => {
    if (e.defaultPrevented || composing.current || composingKey(e)) return;
    const el = e.currentTarget;
    if (menu?.id === b.id && e.key === 'Escape') { e.preventDefault(); dismiss(b.id); return; }
    if (e.altKey || e.shiftKey || (e.key !== 'Enter' && (e.ctrlKey || e.metaKey))) return;
    const divider = b.type === 'divider';
    const selection = getSelection();
    if (!divider && (!selection?.isCollapsed || !el.contains(selection.anchorNode))) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!e.repeat) { dismiss(b.id); void add(b.id); }
      return;
    }
    if (menu?.id === b.id) {
      const list = items(menu.q);
      if (list.length && caretAtEnd(el)) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, i: (menu.i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length }); const active = document.getElementById(optionId(b.id, list[menu.i][0])); active?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return; }
        if (e.key === 'Enter' && list[menu.i]) { e.preventDefault(); if (!e.repeat) pick(b, list[menu.i][0]); return; }
      }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(e.key)) dismiss(b.id);
    }
    if (e.key === 'Enter' && !divider && b.type !== 'code_block') {
      e.preventDefault();
      if (e.repeat) return;
      if (LISTY.includes(b.type) && !readEditorText(el)) { saves.edit(b, { type: 'paragraph', properties: {} }); return; }
      void saves.flush(b.id);
      void add(b.id, LISTY.includes(b.type) ? b.type : 'paragraph');
    } else if ((divider && (e.key === 'Backspace' || e.key === 'Delete'))
      || (e.key === 'Backspace' && displayed.length > 1 && !readEditorText(el))) {
      e.preventDefault();
      if (!e.repeat) void remove(b, el, displayed[i - 1] ?? displayed[i + 1]);
    }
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
      <PageBreadcrumbs workspaceName={ws.name} trail={pageTrail ?? [{ id: pageId, title: page.title }]} siblings={pageSiblings ?? [{ id: pageId, title: page.title }]} currentId={pageId} go={go} />
      <span className="saved" aria-live="polite">{composingBlock && !hasDrafts ? 'Unsaved block changes' : blockSaveStatus(drafts)}</span>
      <span className="presence"><span className={live === 'Live' ? 'live' : 'off'}>{live}</span>
        {people.map(p => <span key={p.userId} className="av" style={{ borderColor: p.color }} role="img" aria-label={p.name + (p.userId === user.id ? ' (you)' : '')} title={p.name}>{p.name[0]}</span>)}</span>
      <PageMenu pageId={pageId} pageTitle={page.title} pageIcon={page.icon} pageCoverUrl={page.coverUrl}
        onPageMetadataChange={metadata => setPage(current => current ? { ...current, ...metadata } : current)}
        displayPreferences={displayPreferences} onDisplayPreferencesChange={updateDisplayPreferences}
        workspace={ws} user={user} socket={socket} go={go} canWrite={!ro} />
      <button type="button" className="btn ghost" onClick={() => setHistoryOpen(true)}>History</button>
      {!ro && <button type="button" className="btn ghost" disabled={takeawaysBusy || drafts.size > 0 || !!composingBlock} onClick={() => void createTakeaways()}>{takeawaysBusy ? 'Creating takeaways…' : 'Key takeaways'}</button>}
      <button type="button" className="btn ghost comment-toggle" aria-expanded={commentsOpen} aria-controls="comments-panel"
        onClick={() => setCommentsOpen(open => !open)}>
        {commentsOpen ? 'Hide comments' : 'Comments'}
        {!!commentCount && <span className="count-badge">{commentCount}</span>}
      </button>
      {!ro && <button className="btn ghost" disabled={unsaved} onClick={trash}>Move to trash</button>}
    </header>
    <VersionHistoryDialog
      pageId={pageId}
      open={historyOpen}
      canWrite={!ro}
      socket={socket}
      onClose={() => setHistoryOpen(false)}
      onRestored={() => reloadPage.current?.()}
    />
    <div className={`editor-with-panel${commentsOpen ? ' comments-open' : ''}`}>
      <div className="editor-main">
    <article className={`doc${displayPreferences.fullWidth ? ' page-full-width' : ''}${displayPreferences.font === 'serif' ? ' page-font-serif' : ''}`} ref={doc}>
      {coverImage && <img className="page-cover" src={coverImage} alt="" loading="lazy" />}
      {rowTitle === undefined && <div className="page-title-row">{page.icon && <span className="page-icon" aria-hidden="true">{page.icon}</span>}<input className="title" value={page.title} readOnly={ro} aria-label="Page title" onChange={e => setPage({ ...page, title: e.target.value })} onBlur={saveTitle} /></div>}
      <PageProvenance pageId={pageId} socket={socket} />
      {loadError && <><p className="err" role="alert">Could not refresh this page. {loadError}</p><button className="btn ghost" onClick={retry}>Retry page</button></>}
      {note && <p className="err" role="alert">{note}</p>}
      {displayed.map((b, i) => {
        const draft = drafts.get(b.id);
        const issue = draft?.issue;
        const latest = issue === 'conflict' ? blocks.find(block => block.id === b.id) : undefined;
        const composingHere = composingBlock?.id === b.id;
        const editable = !ro && legacyEditable(b) && (issue !== 'deleted' || composingHere);
        const open = menu?.id === b.id && editable && !composingHere && b.type === 'paragraph';
        const choices = open ? items(menu.q) : [];
        const activeOption = choices[menu?.i]?.[0];
        n = b.type === 'numbered_list' ? n + 1 : 0;
        return (<div key={b.id} className="row">
          <button type="button" className="comment-pin" aria-label="Open comments for this block" title="Comment on this block"
            onClick={() => { setCommentBlockId(b.id); setCommentsOpen(true); focusBlock(b.id); }}>
            <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
              <path d="M5 5h14v10h-8l-4 4v-4H5z" />
            </svg>
          </button>
          {!legacyEditable(b) && <span className="dim">{b.type} · Read-only in the basic editor</span>}
          <Block b={composingHere ? composingBlock : b} n={n} ro={!editable} composing={composingHere} here={people.filter(p => p.activeBlockId === b.id && p.userId !== user.id)}
            menuOpen={open} activeOption={activeOption && optionId(b.id, activeOption)}
            onInput={(el, event, length) => onInput(b, el, event, length)} onKey={e => onKey(e, b, i)}
            onDismiss={() => dismiss(b.id)} onCompose={el => onCompose(b, el)} onCommit={el => onCommit(b, el)}
            onFocus={() => { if (live === 'Live') socket.volatile.emit('client:cursor_move', { pageId, blockId: b.id, cursorOffset: 0 }); }}
            onCheck={() => saves.edit(b, { properties: { ...b.properties, checked: !b.properties?.checked } })} />
          {open && (choices.length ? <ul className="menu" id={menuId(b.id)} role="listbox" aria-label="Block type">{choices.map(([t, l], j) =>
            <li key={t} id={optionId(b.id, t)} role="option" aria-selected={j === menu.i} className={j === menu.i ? 'on' : ''}
              onMouseDown={e => { if (e.button === 0) e.preventDefault(); }} onClick={() => pick(b, t)}>{l}</li>)}</ul>
            : <div className="menu dim" id={menuId(b.id)} role="status">No blocks match</div>)}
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
      {!ro && <button type="button" className="start" aria-disabled={adding || undefined} onClick={() => add(null)}>
        {displayed.length ? 'Add block' : 'Click here to start writing'}
      </button>}
    </article>
      </div>
      {commentsOpen && (
        <CommentsPanel
          pageId={pageId}
          workspace={ws}
          user={user}
          socket={socket}
          canWrite={!ro}
          activeBlockId={commentBlockId}
          onActiveBlockChange={setCommentBlockId}
          onClose={() => setCommentsOpen(false)}
          onFocusBlock={focusBlock}
          initialCommentId={deepLinkComment}
          onMetaChange={(meta) => onCommentCountChange?.(pageId, meta.unresolvedThreads)}
        />
      )}
    </div>
  </>);
}
