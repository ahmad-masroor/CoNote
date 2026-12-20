import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { Block, BlockOperationType, BlockType, Page, PageBlockBatchResult, ServerPermissionRevoked, UserPresence } from '@conote/contracts';
import { baseKeymap, chainCommands, createParagraphNear, liftEmptyBlock, newlineInCode, selectAll, splitBlockAs, toggleMark } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { widgetViews,extras } from './NoteWidgets';
import { Actions, Suggestions, LinkedFrom, parsePaste, mathDecorations, indent, insertAttachment, prefixes, moveBlock } from './NoteActions';
import { type Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import 'prosemirror-view/style/prosemirror.css';
import { api } from './api';
import { useToast } from './appShell';
import CommentsPanel, { readCommentDeepLink } from './CommentsPanel';
import type { EditorProps } from './Editor';
import NoteFormatting from './NoteFormatting';
import PageMenu from './PageMenu';
import { safeWebImageUrl } from './pageDisplay';
import { extractTakeaways, formatTakeaways } from './takeaways';
import { readPageDisplayPreferences, writePageDisplayPreferences, type PageDisplayPreferences } from './pageDisplayPreferences';
import PageBreadcrumbs from './PageBreadcrumbs';
import PageProvenance from './PageProvenance';
import VersionHistoryDialog from './VersionHistory';
import type { SavedNoteBlock } from './noteChanges';
import { fromNoteDocument, noteIds, noteSchema, toNoteDocument, type NoteBlock } from './noteDocument';
import { createNoteSync, type NoteSaveState } from './noteSync';
import './richNote.css';

const BLOCK_TYPES: [BlockType, string][] = [
  ['paragraph', 'Text'], ['heading_1', 'Heading 1'], ['heading_2', 'Heading 2'], ['heading_3', 'Heading 3'],
  ['bullet_list', 'Bulleted list'], ['numbered_list', 'Numbered list'], ['checklist', 'To-do'],
  ['code_block', 'Code block'], ['quote', 'Quote'], ['callout', 'Callout'], ['divider', 'Divider'], ...extras.map(([type,label]):[BlockType,string]=>[type,label])
];
const REMOTE = 'conote:remote';
const { nodes, marks } = noteSchema;

function snapshot(blocks: Block[]): SavedNoteBlock[] {
  const versions = new Map(blocks.map(block => [block.id, block.version]));
  return fromNoteDocument(toNoteDocument(blocks)).map(block => ({ ...block, version: versions.get(block.id)! }));
}

const addParagraph: Command = (state, dispatch) => {
  const { $to } = state.selection;
  const after = $to.depth > 0 ? $to.after(1) : $to.pos;
  if (dispatch) {
    const tr = state.tr.insert(after, nodes.paragraph.create());
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView());
  }
  return true;
};

const softBreak: Command = (state, dispatch) => {
  if (newlineInCode(state, dispatch)) return true;
  if (!state.selection.$from.parent.inlineContent) return false;
  if (dispatch) dispatch(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
  return true;
};

const split = splitBlockAs((node, atEnd) => {
  if (node.type === nodes.checklist) return { type: node.type, attrs: { properties: { ...node.attrs.properties, checked: false } } };
  if (node.type === nodes.bullet_list || node.type === nodes.numbered_list) return { type: node.type };
  return atEnd ? { type: nodes.paragraph } : null;
});

const shortcuts = keymap({
  'Mod-a': selectAll,
  'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo,
  'Mod-b': toggleMark(marks.bold), 'Mod-i': toggleMark(marks.italic), 'Mod-u': toggleMark(marks.underline),
  'Mod-Enter': addParagraph, 'Shift-Enter': softBreak,
  Enter: chainCommands(newlineInCode, createParagraphNear, liftEmptyBlock, split)
});

function atBlock(state: EditorState) {
  const { $from } = state.selection;
  const pos = $from.depth > 0 ? $from.before(1) : $from.pos;
  return { pos, block: state.doc.nodeAt(pos) };
}

function turnInto(view: EditorView, type: BlockType, consumeCommand = false) {
  if (!view.editable || view.composing) return;
  const { block, pos } = atBlock(view.state);
  if (!block) return;
  const id = block.attrs.id || crypto.randomUUID();
  const source = fromNoteDocument(view.state.doc).find(row => row.id === id);
  const content = consumeCommand ? '' : source?.content ?? block.textContent;
  if (type === block.type.name && !consumeCommand) return;
  if (consumeCommand) {
    try {
      const recent = (localStorage.getItem('conote-recent-types') || '').split(',');
      localStorage.setItem('conote-recent-types',[...new Set([type,...recent])].slice(0,4).join(','));
    } catch { /* Storage may be disabled. */ }
  }
  const properties = { ...source?.properties };
  if (consumeCommand || type === 'divider' || type === 'code_block') delete properties.inlineMarks;
  if (type === 'checklist' && !properties.checked) properties.checked = false;
  const replacement = toNoteDocument([{ id, type, content: type === 'divider' ? '' : content, properties }]).firstChild!;
  const tr = view.state.tr;
  let caret = pos + 1;
  if (type === 'divider') {
    const after = content ? pos + block.nodeSize : pos;
    const divider = content ? replacement.type.create({ ...replacement.attrs, id: null }) : replacement;
    tr.replaceWith(after, content ? after : pos + block.nodeSize, [divider, nodes.paragraph.create()]);
    caret = after + divider.nodeSize + 1;
  } else {
    tr.replaceWith(pos, pos + block.nodeSize, replacement);
    caret = pos + replacement.nodeSize - 1;
  }
  view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(caret))).scrollIntoView());
  view.focus();
}

function slashQuery(view: EditorView) {
  const { selection: { $from, empty } } = view.state;
  const text = $from.parent.textContent;
  return empty && $from.parent.type === nodes.paragraph && $from.parentOffset === $from.parent.content.size && /^\/[\w -]{0,24}$/.test(text)
    ? { id: $from.parent.attrs.id as string, text } : null;
}

function slashMatches(text: string) {
  let recent:string[]=[];
  try { recent=(localStorage.getItem('conote-recent-types')||'').split(','); } catch { /* optional preference */ }
  const rank = (type:string)=>recent.includes(type)?recent.indexOf(type):10;
  return [...BLOCK_TYPES].sort(([a],[b])=>rank(a)-rank(b)).filter(([type, label]) => `${type} ${label} ${commandInfo(type).detail} ${commandInfo(type).category}`.toLowerCase().includes(text.slice(1).toLowerCase()));
}

function commandInfo(type:BlockType) {
  const extra=extras.find(item=>item[0]===type);
  let category='Writing';
  if (['checklist','bullet_list','numbered_list','toggle'].includes(type)) category='Lists';
  if (['image','file','embed','bookmark'].includes(type)) category='Media';
  if (['table','columns','toc','divider'].includes(type)) category='Layout';
  if (['page_link','database_view'].includes(type)) category='Workspace';
  const descriptions = {
    paragraph:'Plain text', heading_1:'Main heading', heading_2:'Section heading', heading_3:'Subheading',
    bullet_list:'Unordered items', numbered_list:'Ordered steps', checklist:'Track a task',
    code_block:'Preformatted text', quote:'Quoted passage', callout:'Emphasize a note', divider:'Horizontal rule'
  };
  const icon=extra?.[2]??({bullet_list:'•',numbered_list:'1.',checklist:'☐',heading_1:'H1',heading_2:'H2',heading_3:'H3',code_block:'<>',divider:'—',quote:'“',callout:'!'}[type]??'¶');
  const detail=extra?.[3]??descriptions[type];
  return {category,icon,detail};
}

function applySnapshot(view: EditorView, doc: PMNode, resetHistory: boolean) {
  if (resetHistory) {
    view.updateState(EditorState.create({ doc, plugins: view.state.plugins }));
    return;
  }
  if (view.state.doc.eq(doc)) return;
  const targetIds = new Set<string>();
  doc.forEach(row => targetIds.add(row.attrs.id));
  const tr = view.state.tr.setMeta(REMOTE, true).setMeta('addToHistory', false);
  const deleteRows: { offset: number; size: number }[] = [];
  view.state.doc.forEach((row, offset) => {
    if (!targetIds.has(row.attrs.id)) deleteRows.push({ offset, size: row.nodeSize });
  });
  if (deleteRows.length === view.state.doc.childCount) {
    view.dispatch(tr.replaceWith(0, view.state.doc.content.size, doc.content));
    return;
  }
  for (const row of deleteRows.reverse()) tr.delete(row.offset, row.offset + row.size);

  // Retain unaffected node ranges so a teammate's changes don't replace local undo history.
  let offset = 0;
  doc.forEach((next, _indexOffset, index) => {
    const current = tr.doc.maybeChild(index);
    if (!current || current.attrs.id !== next.attrs.id) {
      let move: { offset: number; size: number } | undefined;
      tr.doc.forEach((row, pos) => {
        if (pos > offset && row.attrs.id === next.attrs.id) move = { offset: pos, size: row.nodeSize };
      });
      if (move) tr.delete(move.offset, move.offset + move.size);
      tr.insert(offset, next);
    } else if (!current.eq(next)) {
      if (current.type !== next.type || !next.isTextblock) {
        tr.replaceWith(offset, offset + current.nodeSize, next);
      } else {
        if (!current.sameMarkup(next)) tr.setNodeMarkup(offset, next.type, next.attrs);
        const start = current.content.findDiffStart(next.content);
        if (start !== null) {
          const end = current.content.findDiffEnd(next.content)!;
          const overlap = Math.max(0, start - Math.min(end.a, end.b));
          tr.replaceWith(offset + 1 + start, offset + 1 + end.a + overlap, next.content.cut(start, end.b + overlap));
        }
      }
    }
    offset += next.nodeSize;
  });
  if (tr.docChanged) view.dispatch(tr);
}

function NoteSurface({ page, rowTitle, initial, pageId, ws, user, dirty, socket, go, pageTrail, pageSiblings, unavailable, commentCount, onCommentCountChange }: EditorProps & {
  page: Page; initial: SavedNoteBlock[]; unavailable: (message: string) => void;
}) {
  const [title, setTitle] = useState(page.title);
  const [pageMeta, setPageMeta] = useState({ icon: page.icon, coverUrl: page.coverUrl });
  const [displayPreferences, setDisplayPreferences] = useState<PageDisplayPreferences>(() => readPageDisplayPreferences(user.id, pageId));
  const coverImage = safeWebImageUrl(pageMeta.coverUrl);
  useEffect(() => {
    const onPageUpdated = (event: { page?: Page }) => {
      if (event.page?.id === pageId) setPageMeta({ icon: event.page.icon, coverUrl: event.page.coverUrl });
    };
    socket.on('server:page_updated', onPageUpdated);
    return () => { socket.off('server:page_updated', onPageUpdated); };
  }, [pageId, socket]);
  useEffect(() => { if (rowTitle !== undefined) setTitle(rowTitle); }, [rowTitle]);
  const [phase, setPhase] = useState<NoteSaveState>({ phase: 'saved' });
  const [statusError, setStatusError] = useState('');
  const [takeawaysBusy, setTakeawaysBusy] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [live, setLive] = useState('Offline');
  const [people, setPeople] = useState<UserPresence[]>([]);
  const [view, setView] = useState<EditorView | null>(null);
  const [revision, redraw] = useState(0);
  const [choice, setChoice] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentBlockId, setCommentBlockId] = useState<string | null>(null);
  const [deepLinkComment, setDeepLinkComment] = useState<string | null>(null);
  const [hoverComment, setHoverComment] = useState<{ id: string; top: number; left: number } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const notify = useToast();
  const host = useRef<HTMLDivElement>(null);
  const dismissed = useRef<string>();
  const selectedChoice = useRef(0);
  const sync = useRef<ReturnType<typeof createNoteSync>>();
  const readOnly = useRef(false);
  const ro = !ws.role || ws.role === 'guest' || ws.isArchived;
  readOnly.current = ro;

  useLayoutEffect(() => {
    let active = true, joined = false, joinAttempt = 0, lastCursor = '', lastCursorTime = 0;
    const atPage = (event: {pageId: string}) => event.pageId === pageId;
    const apiPath = `/pages/${pageId}/blocks`;
    const engine = new EditorView(host.current, {
      state: EditorState.create({ doc: toNoteDocument(initial), plugins: [history(), noteIds, shortcuts, keymap(baseKeymap)] }),
      editable: () => active && !readOnly.current,
      attributes: state => ({
        'aria-label': 'Note body', role: readOnly.current ? 'document' : 'textbox',
        ...(!readOnly.current && { 'aria-multiline': 'true', 'aria-describedby': 'note-keyboard-help' }),
        'data-empty': state.doc.childCount === 1 && state.doc.firstChild!.type === nodes.paragraph && !state.doc.firstChild!.content.size ? 'true' : 'false'
      }),
      nodeViews: widgetViews(pageId,ws.id),
      decorations: state=>mathDecorations(state.doc),
      clipboardTextParser: parsePaste,
      handleClick(_view,_pos,event) {
        const link=(event.target as Element).closest('a');
        if(!link || !link.getAttribute('href'))return false;
        if(link.hash.startsWith('#/p/')){go(link.hash.slice(1));return true;}
        if(event.ctrlKey||event.metaKey){window.open(link.href,'_blank','noopener,noreferrer');return true;}
        return false;
      },
      handlePaste(editor,event) {
        const file=event.clipboardData?.files[0];
        if(!editor.editable||!file)return false;
        void insertAttachment(editor,pageId,file,editor.state.selection.from,setStatusError);
        return true;
      },
      handleDrop(editor,event) {
        if(!editor.editable)return false;
        const file=event.dataTransfer?.files[0];
        if(file){
          const pos=editor.posAtCoords({left:event.clientX,top:event.clientY})?.pos??editor.state.selection.from;
          void insertAttachment(editor,pageId,file,pos,setStatusError);
          return true;
        }
        const id=event.dataTransfer?.getData('application/x-conote-block');
        const target=(event.target as HTMLElement).closest<HTMLElement>('[data-b]');
        if(!id||!target?.dataset.b)return false;
        const after=target.classList.contains('note-drop-end');
        target.classList.remove('note-drop','note-drop-end');
        moveBlock(editor,id,target.dataset.b,after);
        return true;
      },
      clipboardTextSerializer: slice => slice.content.textBetween(0, slice.content.size, '\n'),
      handleKeyDown(editor, event) {
        if (!editor.editable || event.isComposing || editor.composing || event.keyCode === 229) return false;
        if(event.key==='Tab')return indent(editor,event.shiftKey?-1:1);
        const { $from,empty }=editor.state.selection;
        const prefix=$from.parent.textContent;
        if(event.key===' '&&empty&&$from.parent.type===nodes.paragraph&&$from.parentOffset===prefix.length&&Object.hasOwn(prefixes,prefix)){
          turnInto(editor,prefixes[prefix],true);
          return true;
        }
        const query = slashQuery(editor);
        if (!query || query.id === dismissed.current) return false;
        if (event.key === 'Escape') {
          dismissed.current = query.id;
          redraw(n => n + 1);
          return true;
        }
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
        const items = slashMatches(query.text);
        if (!items.length) return false;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          selectedChoice.current = (selectedChoice.current + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
          setChoice(selectedChoice.current);
          return true;
        }
        if (event.key !== 'Enter') return false;
        turnInto(editor, items[selectedChoice.current % items.length][0], true);
        return true;
      },
      handleDOMEvents: {
        dragover(editor,event) {
          if(!event.dataTransfer?.types.includes('application/x-conote-block'))return false;
          event.preventDefault();
          editor.dom.querySelector('.note-drop')?.classList.remove('note-drop');
          editor.dom.querySelector('.note-drop-end')?.classList.remove('note-drop-end');
          const target=(event.target as HTMLElement).closest('[data-b]');
          if(target){
            const rect=target.getBoundingClientRect();
            target.classList.add(event.clientY>rect.top+rect.height/2?'note-drop-end':'note-drop');
          }
          return true;
        },
        compositionstart(editor) { if (editor.editable) dirty.current = true; return false; },
        compositionend(editor) { if (editor.editable) sync.current?.changed(); return false; },
        change(editor, event) {
          const input = event.target;
          if (!(input instanceof HTMLInputElement) || !input.hasAttribute('data-note-check')) return false;
          const id = input.closest<HTMLElement>('[data-b]')?.dataset.b;
          editor.state.doc.forEach((row, offset) => {
            if (row.attrs.id !== id || row.type !== nodes.checklist) return;
            if (editor.editable && !editor.composing) editor.dispatch(editor.state.tr.setNodeAttribute(offset, 'properties', { ...row.attrs.properties, checked: input.checked }));
            else input.checked = row.attrs.properties.checked === true;
          });
          return true;
        }
      },
      dispatchTransaction(transaction) {
        const remote = transaction.getMeta(REMOTE);
        if (!active || (transaction.docChanged && !remote && readOnly.current)) return;
        const before = slashQuery(engine)?.text;
        engine.updateState(engine.state.apply(transaction));
        if(transaction.docChanged)engine.dom.dispatchEvent(new Event('note-change'));
        const after = slashQuery(engine);
        if (before !== after?.text) { selectedChoice.current = 0; setChoice(0); }
        if (!after) dismissed.current = undefined;
        syncCheckboxes(engine);
        redraw(n => n + 1);
        if (transaction.docChanged && !remote) sync.current?.changed();
        if (!joined || remote || !engine.hasFocus()) return;
        const { $from } = engine.state.selection;
        const id = $from.depth > 0 ? $from.node(1).attrs.id : null;
        const key = `${id}:${$from.parentOffset}`;
        const now = performance.now();
        if (key !== lastCursor && now - lastCursorTime > 100) {
          lastCursor = key; lastCursorTime = now;
          socket.volatile.emit('client:cursor_move', { pageId, blockId: id, cursorOffset: $from.parentOffset });
        }
      }
    });

    const state = createNoteSync(initial, {
      read: () => fromNoteDocument(engine.state.doc),
      render: (rows, resetHistory) => { applySnapshot(engine, toNoteDocument(rows), resetHistory); syncCheckboxes(engine); redraw(n => n + 1); },
      load: () => api.get<Block[]>(apiPath).then(snapshot),
      write: batch => api.post<PageBlockBatchResult>(`${apiPath}/batch`, batch),
      canWrite: () => active && !readOnly.current,
      composing: () => engine.composing,
      onState: value => { dirty.current = value.phase !== 'saved'; setPhase(value); },
      onRefreshError: setSyncError,
      onAccessLost: unavailable
    });
    sync.current = state;
    syncCheckboxes(engine);
    setView(engine);

    const join = () => {
      const attempt = ++joinAttempt;
      setLive('Joining...');
      socket.timeout(5000).emit('client:join_page', { pageId, workspaceId: ws.id }, (error: Error | null, result?: {ok: boolean}) => {
        if (!active || attempt !== joinAttempt || !socket.connected) return;
        joined = !error && !!result?.ok;
        setLive(joined ? 'Live' : 'Offline');
        if (joined) state.refresh();
      });
    };
    const handlers = {
      connect: join,
      disconnect: () => { ++joinAttempt; joined = false; setLive('Offline'); setPeople([]); },
      'server:presence_sync': (event: { pageId: string; users: UserPresence[] }) => { if (atPage(event)) setPeople(event.users); },
      'server:user_joined': (event: { pageId: string; user: UserPresence }) => { if (atPage(event)) setPeople(people => [...people.filter(p => p.userId !== event.user.userId), event.user]); },
      'server:user_left': (event: { pageId: string; userId: string }) => { if (atPage(event)) setPeople(people => people.filter(p => p.userId !== event.userId)); },
      'server:block_applied': (event: { block: Block; opType: BlockOperationType }) => { if (event.block.pageId === pageId && event.block.workspaceId === ws.id) state.refresh(); },
      'server:version_restored': (event: { pageId: string; versionNumber: number; actorId?: string }) => {
        if (!atPage(event)) return;
        if (event.actorId !== user.id) {
          notify(
            dirty.current
              ? `A collaborator restored this page to version #${event.versionNumber}. Your unsaved draft is still here; resolve any conflict when it saves.`
              : `A collaborator restored this page to version #${event.versionNumber}.`
          );
        }
        state.refresh();
      },
      'server:permission_revoked': (event: ServerPermissionRevoked) => {
        if (event.workspaceId !== ws.id || (event.pageId && !atPage(event as {pageId: string}))) return;
        active = false;
        state.dispose();
        dirty.current = false;
        unavailable('This note is no longer available.');
        go('/');
      }
    };
    for (const [name, handler] of Object.entries(handlers)) socket.on(name, handler);
    if (socket.connected) join();
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current || engine.composing) { event.preventDefault(); event.returnValue = ''; } };
    addEventListener('beforeunload', warn);
    // A save that failed offline is retried as soon as the connection returns.
    const reconnected = () => sync.current?.retry();
    addEventListener('online', reconnected);
    return () => {
      removeEventListener('online', reconnected);
      active = false;
      state.dispose();
      sync.current = undefined;
      dirty.current = false;
      engine.destroy();
      removeEventListener('beforeunload', warn);
      for (const [name, handler] of Object.entries(handlers)) socket.off(name, handler);
      if (socket.connected) socket.emit('client:leave_page', { pageId });
    };
  }, [initial, pageId, socket, ws.id]);

  useLayoutEffect(() => {
    if (!view || view.isDestroyed) return;
    view.setProps({});
    syncCheckboxes(view);
  }, [view, ro]);

  useEffect(() => {
    const syncDeepLink = () => {
      const link = readCommentDeepLink();
      if (!link.blockId && !link.commentId) return;
      if (link.commentId) setCommentsOpen(true);
      if (link.blockId) focusBlock(link.blockId);
      if (link.commentId) setDeepLinkComment(link.commentId);
    };
    syncDeepLink();
    addEventListener('hashchange', syncDeepLink);
    return () => removeEventListener('hashchange', syncDeepLink);
  }, [pageId]);

  function focusBlock(blockId: string) {
    setCommentBlockId(blockId);
    const element = host.current?.querySelector<HTMLElement>(`[data-b="${CSS.escape(blockId)}"]`);
    if (!element) return;
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    element.classList.add('block-flash');
    setTimeout(() => element.classList.remove('block-flash'), 1500);
  }

  function handleSurfaceMove(event: ReactMouseEvent<HTMLDivElement>) {
    const target = (event.target as HTMLElement).closest?.('[data-b]') as HTMLElement | null;
    const id = target?.dataset.b;
    if (!id || !target || !host.current?.contains(target)) {
      setHoverComment((current) => (current ? null : current));
      return;
    }
    const rect = target.getBoundingClientRect();
    const left = Math.max(8, rect.left - 38);
    const top = rect.top + 2;
    setHoverComment((current) =>
      current && current.id === id && Math.abs(current.left - left) < 1 && Math.abs(current.top - top) < 1
        ? current
        : { id, left, top }
    );
  }

  async function saveTitle() {
    if (ro || !title.trim()) return;
    try { await api.patch(`/pages/${pageId}`, { title: title.trim() }); }
    catch (error) { setStatusError(error.message); }
  }

  async function createTakeaways() {
    if (ro || phase.phase !== 'saved' || dirty.current || takeawaysBusy) return;
    setTakeawaysBusy(true);
    setStatusError('');
    try {
      const blocks = await api.get<Block[]>(`/pages/${pageId}/blocks`);
      const items = extractTakeaways(blocks.map(block => block.content).join('\n'));
      if (!items.length) { setStatusError('Add a few complete sentences before creating key takeaways.'); return; }
      await api.post(`/pages/${pageId}/blocks`, { type: 'callout', content: formatTakeaways(items), properties: { calloutType: 'info' } });
      await sync.current?.refresh();
      notify('Key takeaways added as a callout.');
    } catch (error) { setStatusError(error.message); }
    finally { setTakeawaysBusy(false); }
  }

  function updateDisplayPreferences(next: PageDisplayPreferences) {
    setDisplayPreferences(next);
    writePageDisplayPreferences(user.id, pageId, next);
  }

  const activeView = view && !view.isDestroyed ? view : null;
  const current = activeView && atBlock(activeView.state).block;
  const query = !ro && activeView && slashQuery(activeView);
  const suggested = query && query.id !== dismissed.current && slashMatches(query.text);
  const issue = phase.phase === 'failed' || phase.phase === 'conflict';
  return <>
    <header className="topbar">
      <PageBreadcrumbs workspaceName={ws.name} trail={pageTrail ?? [{ id: pageId, title }]} siblings={pageSiblings ?? [{ id: pageId, title }]} currentId={pageId} go={go} />
      <span className="saved" aria-live="polite">{phase.phase === 'saved' ? 'All block changes saved' : phase.phase === 'saving' ? 'Saving note...' : 'Unsaved block changes'}</span>
      <span className="presence"><span className={live === 'Live' ? 'live' : 'off'}>{live}</span>
        {people.map(person => <span key={person.userId} className="av" style={{ borderColor: person.color }} role="img" aria-label={person.name + (person.userId === user.id ? ' (you)' : '')} title={person.name}>{person.name[0]}</span>)}
      </span>
      <PageMenu pageId={pageId} pageTitle={title} pageIcon={pageMeta.icon} pageCoverUrl={pageMeta.coverUrl}
        onPageMetadataChange={metadata => setPageMeta({ icon: metadata.icon ?? null, coverUrl: metadata.coverUrl ?? null })}
        displayPreferences={displayPreferences} onDisplayPreferencesChange={updateDisplayPreferences}
        workspace={ws} user={user} socket={socket} go={go} canWrite={!ro} />
      <button type="button" className="btn ghost" onClick={() => setHistoryOpen(true)}>History</button>
      {!ro && <button type="button" className="btn ghost" disabled={takeawaysBusy || phase.phase !== 'saved'} onClick={() => void createTakeaways()}>{takeawaysBusy ? 'Creating takeaways…' : 'Key takeaways'}</button>}
      <button type="button" className="btn ghost comment-toggle" aria-expanded={commentsOpen} aria-controls="comments-panel"
        onClick={() => setCommentsOpen(open => !open)}>
        {commentsOpen ? 'Hide comments' : 'Comments'}
        {!!commentCount && <span className="count-badge">{commentCount}</span>}
      </button>
      {!ro && <button className="btn ghost" disabled={phase.phase !== 'saved'} onClick={() => {
        if (!dirty.current) void api.del(`/pages/${pageId}`).then(() => go('/')).catch(error => setStatusError(error.message));
      }}>Move to trash</button>}
    </header>
    <VersionHistoryDialog
      pageId={pageId}
      open={historyOpen}
      canWrite={!ro}
      socket={socket}
      onClose={() => setHistoryOpen(false)}
      onRestored={() => sync.current?.refresh()}
    />
    <div className={`editor-with-panel${commentsOpen ? ' comments-open' : ''}`}>
      <div className="editor-main">
    <article className={`doc rich-note${displayPreferences.fullWidth ? ' page-full-width' : ''}${displayPreferences.font === 'serif' ? ' page-font-serif' : ''}`}>
      {coverImage && <img className="page-cover" src={coverImage} alt="" loading="lazy" />}
      {rowTitle === undefined && <div className="page-title-row">{pageMeta.icon && <span className="page-icon" aria-hidden="true">{pageMeta.icon}</span>}<input className="title" value={title} readOnly={ro} aria-label="Page title" onChange={event => setTitle(event.target.value)} onBlur={saveTitle} /></div>}
      <PageProvenance pageId={pageId} socket={socket} />
      {statusError && <p className="err" role="alert">{statusError}</p>}
      {syncError && <div className="save-issue"><p role="alert">Could not refresh this note. {syncError}</p><button className="btn ghost" onClick={() => sync.current?.refresh()}>Retry refresh</button></div>}
      {issue && <div className="save-issue">
        <p role="alert">{phase.message}</p>
        <div className="save-actions">
          {!ro && (phase.phase === 'failed' ? <button className="btn dark" onClick={() => sync.current?.retry()}>Retry save</button>
            : <button className="btn dark" onClick={() => sync.current?.resolve(true)}>Apply my draft</button>)}
          <button className="btn ghost" onClick={() => sync.current?.resolve(false)}>Use saved version</button>
        </div>
        <details><summary>Copy draft</summary><textarea aria-label="Unsaved note text" readOnly rows={5}
          value={activeView?.state.doc.textBetween(0, activeView.state.doc.content.size, '\n') ?? ''} /></details>
      </div>}
      {phase.phase === 'resolving' && <p role="status" className="dim">Checking the saved version...</p>}
      {!ro && <div className="note-tools">
        {activeView&&<Actions view={activeView} pageId={pageId} comment={id=>{setCommentBlockId(id);setCommentsOpen(true);focusBlock(id)}}/>}
        <NoteFormatting view={activeView} revision={revision} />
        <label className="note-block-type">Block type <select value={current?.type.name ?? 'paragraph'} disabled={!current || activeView?.composing}
          onChange={event => { if (activeView) turnInto(activeView, event.target.value as BlockType); }}>
          {BLOCK_TYPES.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select></label>
      </div>}
      {!ro && <p className="sr-only" id="note-keyboard-help">Use Shift+Enter for a line break and Control or Command+Enter to add a block. Use Shift+F10 to open formatting.</p>}
      <div className="note-surface-frame" onMouseMove={handleSurfaceMove} onMouseLeave={e=>{if(!(e.relatedTarget instanceof Element && e.relatedTarget.closest(".note-handle,.comment-hover-button")))setHoverComment(null)}}>
        <div className="note-surface" ref={host} />
      </div>
      {activeView&&!ro&&<Suggestions view={activeView} workspaceId={ws.id}/>}
      {suggested && (suggested.length ? <div className="note-block-suggestions" role="group" aria-label="Block suggestions">{suggested.map(([type, label], index) => (
        <button className={index === choice ? 'on' : undefined} key={type} type="button" onMouseDown={event => event.preventDefault()}
          onClick={() => { if (activeView && slashQuery(activeView)?.text === query.text) turnInto(activeView, type, true); }}>{commandInfo(type).icon} {label}
            <small>{commandInfo(type).category} · {commandInfo(type).detail}</small></button>
      ))}</div> : <p className="dim" role="status">No block types match.</p>)}
      {!ro && activeView && <button type="button" className="btn ghost note-add" onClick={() => {
        const { state } = activeView;
        if (!activeView.composing && state.doc.lastChild?.attrs.id) {
          const tr = state.tr.insert(state.doc.content.size, nodes.paragraph.create());
          activeView.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView());
        }
        activeView.focus();
      }}>Add block</button>}
      <LinkedFrom pageId={pageId}/>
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
    {hoverComment&&!ro&&activeView&&<button type="button" className="note-handle" draggable
      aria-label="Drag block or use Actions to move it" style={{left:Math.max(2,hoverComment.left-27),top:hoverComment.top}}
      onDragStart={e=>e.dataTransfer.setData('application/x-conote-block',hoverComment.id)}
      onDragEnd={()=>activeView.dom.querySelector('.note-drop,.note-drop-end')?.classList.remove('note-drop','note-drop-end')}
      onClick={()=>{activeView.state.doc.forEach((node,pos)=>{
        if(node.attrs.id===hoverComment.id)activeView.dispatch(activeView.state.tr.setSelection(TextSelection.near(activeView.state.doc.resolve(pos+1))));
      });focusBlock(hoverComment.id);document.querySelector<HTMLDetailsElement>('.note-actions')?.setAttribute('open','')}}>⠿</button>}
    {hoverComment && (
      <button
        type="button"
        className="comment-hover-button"
        style={{ left: hoverComment.left, top: hoverComment.top }}
        aria-label="Open comments for this block"
        title="Comment on this block"
        onClick={() => {
          setCommentBlockId(hoverComment.id);
          setCommentsOpen(true);
          focusBlock(hoverComment.id);
        }}
      >
        <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
          <path d="M5 5h14v10h-8l-4 4v-4H5z" />
        </svg>
      </button>
    )}
  </>;
}

function syncCheckboxes(view: EditorView) {
  for (const input of view.dom.querySelectorAll<HTMLInputElement>('input[data-note-check]')) input.disabled = !view.editable;
}

export default function RichNoteEditor(props: EditorProps) {
  const [loaded, setLoaded] = useState<{ page: Page; blocks: SavedNoteBlock[] }>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const { pageId, ws } = props;
  useEffect(() => {
    let alive = true;
    Promise.all([api.get<Page>(`/pages/${pageId}`), api.get<Block[]>(`/pages/${pageId}/blocks`)]).then(([page, blocks]) => {
      if (!alive) return;
      if (page.workspaceId !== ws.id || blocks.some(block => block.pageId !== pageId || block.workspaceId !== ws.id)) {
        setError('This note is in a different workspace.');
      } else {
        setLoaded({ page, blocks: snapshot(blocks) });
      }
    }).catch(error => { if (alive) setError(error.message); });
    return () => { alive = false; };
  }, [pageId, ws.id, attempt]);

  if (loaded) return <NoteSurface {...props} page={loaded.page} initial={loaded.blocks} unavailable={message => {
    props.dirty.current = false;
    setError(message);
    setLoaded(undefined);
  }} />;
  return <div className="doc">{error ? <><p className="err" role="alert">{error}</p>
    <button className="btn ghost" onClick={() => { setError(''); retry(n => n + 1); }}>Retry page</button></>
    : <p className="empty" role="status">Loading page...</p>}</div>;
}
