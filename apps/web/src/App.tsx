import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import { api, refresh, serverReachable, setSession, onAuthLost, connectSocket, closeSocket } from './api';
import type { AiImportSource, Block, Database, ImportPreview, PageTemplateRecord, Notification, Page, PageTreeNode, SearchResultItem, ServerPermissionRevoked, SidebarPreferences, SidebarPreferencesResponse, UserSummary, Workspace } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import './database.css';
import { EmptyState, ErrorBoundary, Skeleton, ToastProvider, useToast } from './appShell';
import { NotificationsBell, NotificationsPage, useNotifications } from './Notifications';
import { matchRoute, type RouteMatch } from './route';
import { Dialog, Icon } from './workspaceUI';
import { filterCommandItems } from './commandPalette';
import { applyTheme } from './theme';
import { createSidebarSync } from './sidebarSync';
import { readSidebarPreferences, recordRecentPage, toggleId, writeSidebarPreferences } from './sidebarPreferences';
import PageBreadcrumbs from './PageBreadcrumbs';
import { findPageContext } from './pageContext';
import { PAGE_TEMPLATES, readSavedPageTemplates, removeSavedPageTemplate, toTemplateBlocks, type PageTemplate } from './pageTemplates';
import { selectTurns, toggleSelectedIndex } from './importReview';
import { AcceptInvite } from './InviteLinks';
import OnboardingTour from './OnboardingTour';
import ZipImport from './ZipImport';
import { clearOfflineCopy, readOfflineCopy, saveOfflinePage, type OfflineCopy } from './offlineCache';

const DatabasePage = lazy(() => import('./DatabasePage'));
const Editor = lazy(() => import('./Editor'));
const Members = lazy(() => import('./Members'));
const PublicSharePage = lazy(() => import('./PublicSharePage'));
const TrashPage = lazy(() => import('./TrashPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));
const ActivityPage = lazy(() => import('./ActivityPage'));
const BoardPage = lazy(() => import('./BoardPage'));
const OfflineReader = lazy(() => import('./OfflineReader'));
const go = p => { location.hash = p; };
const ago = d => { const m = Math.round((Date.now() - new Date(d).getTime()) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
type Flat = PageTreeNode & { trail: string[] };
const flat = (t: PageTreeNode[], trail: string[] = []): Flat[] => t.flatMap(n => [{ ...n, trail }, ...flat(n.children || [], [...trail, n.title])]);
const initials = s => s.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
const NARROW_VIEW = '(max-width: 53.75em)';
const confirmLeave = (dirty: MutableRefObject<boolean>) => !dirty.current || window.confirm('Leave this page and discard unsaved block drafts?');
type FollowLink = (event: MouseEvent<HTMLAnchorElement>) => void;

function useHash(dirty: MutableRefObject<boolean>) {
  const [h, setH] = useState(location.hash.slice(1) || '/');
  const current = useRef(h);
  useEffect(() => {
    const sync = () => {
      const next = location.hash.slice(1) || '/';
      if (next === current.current) return;
      if (!confirmLeave(dirty)) {
        history.replaceState(history.state, '', `#${current.current}`);
        return;
      }
      current.current = next;
      setH(next);
    };
    addEventListener('hashchange', sync);
    return () => removeEventListener('hashchange', sync);
  }, [dirty]);
  return h;
}

function Auth({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ email: '', password: '', fullName: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { document.title = 'CoNote'; }, []);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const d = await api.post(`/auth/${mode}`, mode === 'login' ? { email: f.email, password: f.password } : f);
      setSession(d.accessToken); onAuth(d.user);
    } catch (x) { setErr(x.details?.[0]?.message || x.message); }
    setBusy(false);
  };
  const login = mode === 'login';
  return (
    <main className="land">
      <section>
        <p className="brand"><span className="logo" aria-hidden="true">c.</span> CoNote</p>
        <p className="eyebrow">A workspace for shared thinking</p>
        <h1 className="display">Your team’s brain, without the <i>noise.</i></h1>
        <p className="lede">A living home for notes, ideas, and the conversations behind them. Write together, keep the structure, and let good thinking compound.</p>
        <ul className="pillars"><li>Write in blocks</li><li>Think together</li><li>Keep the context</li></ul>
      </section>
      <form className="card auth" onSubmit={submit}>
        <span className="sticky">“one version of the truth”</span>
        <h2>{login ? 'Open your space' : 'Make a workspace'}</h2>
        {!login && <label>Full name<input required value={f.fullName} onChange={set('fullName')} autoComplete="name" /></label>}
        <label>Email<input type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></label>
        <label>Password<input type="password" required minLength={login ? undefined : 8} value={f.password} onChange={set('password')} autoComplete={login ? 'current-password' : 'new-password'} /></label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn orange" disabled={busy}>{busy ? 'One moment…' : login ? 'Open space' : 'Make a workspace'}</button>
        <button type="button" className="link" onClick={() => { setMode(login ? 'register' : 'login'); setErr(''); }}>{login ? 'New here? Make a workspace' : 'Have an account? Open your space'}</button>
      </form>
    </main>
  );
}

function PendingView({ route }: { route: RouteMatch }) {
  return (
    <section className="dash">
      <p className="eyebrow">{route.title}</p>
      <h1 className="display">{route.title}</h1>
      <EmptyState title={`${route.title} view`} description="This view is routed and arrives in an upcoming build phase." action={<a className="btn ghost" href="#/">Back to overview</a>} />
    </section>
  );
}

function NotFound({ path }: { path: string }) {
  return (
    <section className="dash">
      <p className="eyebrow">404</p>
      <h1 className="display">Page not <i>found.</i></h1>
      <EmptyState title="No view matches that address." description={`Nothing is routed at ${path}. Check the link or head back to your workspace.`} action={<a className="btn dark" href="#/">Back to overview</a>} />
    </section>
  );
}

function LoadingPages({ treeView }: { treeView: { error?: string } | null }) {
  return (
    <div className="dash">
      {treeView?.error ? <p className="empty" role="alert">{treeView.error}</p> : <Skeleton label="Loading pages..." lines={4} />}
    </div>
  );
}

function SignedOutView({ onAuth }: { onAuth: (user: UserSummary) => void }) {
  const [path, setPath] = useState(() => location.hash.slice(1) || '/');
  useEffect(() => {
    const sync = () => setPath(location.hash.slice(1) || '/');
    addEventListener('hashchange', sync);
    return () => removeEventListener('hashchange', sync);
  }, []);
  const route = matchRoute(path);
  return route.name === 'publicShare' ? (
    <Suspense fallback={<div className="splash">Opening shared page...</div>}><PublicSharePage token={route.params.token} user={null} /></Suspense>
  ) : (
    <Auth onAuth={onAuth} />
  );
}

function PageNode({ n, depth, active, closed, toggle, add, follow, commentCounts, favorite, favoriteIds, toggleFavorite, movePage }: {
  n: PageTreeNode; depth: number; active: string | null; closed: Set<string>;
  toggle: (id: string) => void; add?: (id: string) => void; follow: FollowLink;
  commentCounts: Record<string, number>;
  favorite: boolean; favoriteIds: string[]; toggleFavorite: (id: string) => void;
  movePage?: (id: string) => void;
}) {
  const children = n.children ?? [];
  const expanded = !closed.has(n.id);
  const branchId = `branch-${n.id}`;
  const openComments = commentCounts[n.id] ?? 0;
  return <li>
    <div className={`node ${active === n.id ? 'on' : ''}`} style={{ paddingInlineStart: Math.min(depth, 4) * 8 }}>
      {children.length > 0 ? <button className="icon-button disclosure" aria-expanded={expanded} aria-controls={branchId}
        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${n.title}`} onClick={() => toggle(n.id)}><Icon name="chevron" /></button>
        : <span className="node-glyph"><Icon name="page" /></span>}
      <a href={`#/p/${n.id}`} onClick={follow} aria-current={active === n.id ? 'page' : undefined}>
        {n.title}
        {openComments > 0 && <span className="count-badge sidebar-comment-badge" title={`${openComments} open comment ${openComments === 1 ? 'thread' : 'threads'}`}>{openComments}<span className="sr-only"> open comment threads</span></span>}
      </a>
      <button className="icon-button favorite-toggle" onClick={() => toggleFavorite(n.id)} aria-label={`${favorite ? 'Remove' : 'Add'} ${n.title} ${favorite ? 'from' : 'to'} favorites`} title={favorite ? 'Remove favorite' : 'Add favorite'}>{favorite ? '★' : '☆'}</button>
      {movePage && <button className="icon-button node-move" title="Move page" aria-label={`Move ${n.title}`} onClick={() => movePage(n.id)}>↕</button>}
      {add && <button className="icon-button node-add" title="Add subpage" aria-label={`Add subpage to ${n.title}`} onClick={() => add(n.id)}><Icon name="plus" /></button>}
    </div>
    {children.length > 0 && <ul id={branchId} hidden={!expanded}>
      {expanded && children.map(child => <PageNode key={child.id} n={child} depth={depth + 1} {...{ active, closed, toggle, add, follow, commentCounts, favoriteIds, toggleFavorite, movePage }} favorite={favoriteIds.includes(child.id)} />)}
    </ul>}
  </li>;
}

function Search({ ws, tree, open, close, follow, newPage, canCreate }: {
  ws: Workspace; tree: PageTreeNode[]; open: boolean; close: () => void; follow: FollowLink;
  newPage: (parent: string | null) => Promise<void>; canCreate: boolean;
}) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ query: string; items?: SearchResultItem[] }>();
  const [attempt, retry] = useState(0);
  const query = text.trim();
  useEffect(() => {
    if (!open || !query) return;
    let alive = true;
    const timer = setTimeout(() => {
      api.get<SearchResultItem[]>(`/workspaces/${ws.id}/search?q=${encodeURIComponent(query)}&limit=8`).then(
        items => { if (alive) setResult({ query, items }); },
        () => { if (alive) setResult({ query }); }
      );
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, open, ws.id, attempt]);
  const current = result?.query === query ? result : undefined;
  const items = current?.items;
  const actions = filterCommandItems([
    { id: 'new-page', label: 'New page', keywords: 'create document note', run: () => { close(); void newPage(null); }, enabled: canCreate },
    { id: 'invite', label: 'Invite or manage members', keywords: 'teammate access role', run: () => { close(); go('/members'); }, enabled: true },
    { id: 'trash', label: 'Open trash', keywords: 'deleted restore', run: () => { close(); go('/trash'); }, enabled: true },
    { id: 'settings', label: 'Open settings', keywords: 'profile workspace appearance', run: () => { close(); go('/settings'); }, enabled: true },
    { id: 'theme', label: 'Toggle light or dark theme', keywords: 'appearance color mode', run: () => {
      close();
      applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    }, enabled: true }
  ], query);
  const recentPages = !query ? flat(tree).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 5) : [];
  return (
    <Dialog className="palette" open={open} onDismiss={close} aria-labelledby="search-heading">
      <div className="palette-head"><h2 id="search-heading">Search workspace</h2>
        <button className="icon-button" onClick={close} aria-label="Close search"><Icon name="close" /></button></div>
      <label className="sr-only" htmlFor="search-query">Search pages and blocks</label>
      <input id="search-query" data-dialog-focus type="search" maxLength={100} autoComplete="off" placeholder="Search pages and blocks"
        value={text} onChange={e => { setText(e.target.value); setResult(undefined); }} />
      <p className="search-status" role="status">{!query ? 'Find a page or a phrase in your notes.'
        : !current ? 'Searching...' : !items ? 'Could not search this workspace.'
        : items.length ? `${items.length} ${items.length === 1 ? 'result' : 'results'} shown` : `No results for "${query}".`}</p>
      {current && !items && <button className="btn ghost search-retry" onClick={() => { setResult(undefined); retry(n => n + 1); }}>Retry search</button>}
      {actions.length > 0 && <section className="palette-actions" aria-labelledby="palette-actions-heading">
        <h3 id="palette-actions-heading">Actions</h3>
        {actions.map(action => <button type="button" key={action.id} disabled={!action.enabled} onClick={action.run}><span>{action.label}</span><small>{action.keywords.split(' ')[0]}</small></button>)}
      </section>}
      {recentPages.length > 0 && <section className="palette-recents" aria-label="Recently edited pages"><h3>Recent pages</h3>
        {recentPages.map(page => <a key={page.id} href={`#/p/${page.id}`} onClick={follow}><Icon name="page" />{page.title}</a>)}
      </section>}
      {Boolean(items?.length) && <ul className="search-results" aria-label="Search results">{items.map(item => (
        <li key={item.blockId ?? item.pageId}><a href={`#/p/${item.pageId}`} onClick={follow}>
          <Icon name="page" /><span><b>{item.pageTitle}</b>{item.snippet && <span>{item.snippet}</span>}</span><Icon name="arrow" />
        </a></li>
      ))}</ul>}
    </Dialog>
  );
}

function Dashboard({ tree, newPage }) {
  const pages = flat(tree).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 8);
  return (
    <section className="dash overview">
      <div className="overview-header">
        <p className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h1 className="display">Good work<br />starts here.</h1>
        <p className="lede">Pick up a thread, or start something worth keeping.</p>
      </div>
      <div className="rowhead"><h2>Continue where you left off</h2>{newPage && <button className="btn dark" onClick={() => newPage(null)}>New page</button>}</div>
      {pages.length
        ? <ul className="recent">{pages.map(p => (
            <li key={p.id}><a href={`#/p/${p.id}`}>
              <span className="chip"><Icon name="page" /></span>
              <span className="recent-page"><b>{p.title}</b>{p.trail.length > 0 && <span>{p.trail.join(' / ')}</span>}</span>
              <time dateTime={p.updatedAt}>{ago(p.updatedAt)}</time>
            </a></li>))}</ul>
        : <EmptyState title={newPage ? 'No pages yet' : 'No pages in this workspace yet'} description={newPage ? 'Make your first page to get going.' : 'Pages created by workspace members will appear here.'} />}
      {newPage && <a className="banner" href="#/import"><span>Keep the conversation with the work.</span><b>Import a chat <Icon name="arrow" /></b></a>}
    </section>
  );
}

const parse = t => {
  const turns: any[] = [];
  for (const line of t.split('\n')) {
    const m = line.match(/^\s*(you|user|human|me|assistant|chatgpt|claude|gemini|ai)\s*:\s*(.*)$/i);
    if (m) turns.push({ role: /^(you|user|human|me)$/i.test(m[1]) ? 'user' : 'assistant', content: m[2] });
    else if (turns.length) turns.at(-1).content += '\n' + line;
  }
  return turns.map(x => ({ ...x, content: x.content.trim(), text: x.content.trim() })).filter(x => x.content);
};

function Import({ tree, workspaceId }) {
  const pages = flat(tree);
  const [text, setText] = useState(''), [name, setName] = useState(''), [src, setSrc] = useState('chatgpt'), [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [selection, setSelection] = useState<number[] | null>(null);
  const md = /\.(md|markdown)$/i.test(name);
  const json = (() => { if (!/\.json$/i.test(name)) return null; try { return JSON.parse(text); } catch { return null; } })();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const targetId = target || pages[0]?.id;
  // Parsing a file only needs some page to route through. Changing the destination must not redo it and lose the
  // user's message selection.
  const previewPage = useRef(targetId);
  previewPage.current = previewPage.current ?? targetId;
  useEffect(() => {
    setPreview(null);
    setSelection(null);
    if (!json || !previewPage.current) return;
    let alive = true;
    setErr('');
    api.post<ImportPreview>(`/pages/${previewPage.current}/import-ai-chat/preview`, { sourceType: src, data: json }).then(
      result => {
        if (!alive) return;
        setPreview(result);
        // A full export holds many conversations; start with just the first.
        const [first] = result.conversations;
        if (result.conversations.length > 1) setSelection(Array.from({ length: first.count }, (_, i) => first.start + i));
      },
      error => { if (alive) setErr(error.message); }
    );
    return () => { alive = false; };
  }, [text, name, src, Boolean(previewPage.current)]);
  const turns = md ? [] : json ? (preview?.turns ?? []).map(turn => ({ role: turn.role, content: turn.text, text: turn.text })) : parse(text);
  const selectedIndices = selection ?? turns.map((_, index) => index);
  const selectedTurns = selectTurns(turns, selection);
  const ready = md ? text.trim() : turns.length;
  const pid = targetId;
  const step = busy ? 3 : ready ? 2 : 1;
  const file = async e => { const f = e.target.files[0]; if (f) { setName(f.name); setSelection(null); setText(await f.text()); } };
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      if (md) await api.post(`/pages/${pid}/import-markdown`, { content: text, fileName: name });
      else await api.post(`/pages/${pid}/import-ai-chat`, {
        sourceType: src as AiImportSource, fileName: name || 'pasted-chat.json',
        data: json || { messages: selectedTurns },
        ...(json && selection ? { selectedTurns: selection } : {})
      });
      go(`/p/${pid}`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const first = turns.find(t => t.role === 'user')?.content.split('\n')[0].slice(0, 70) || name || 'Your imported chat';
  return (
    <section className="dash">
      <p className="eyebrow">Keep the answers. Keep the source.</p>
      <h1 className="display">Bring the conversation<br />into the work.</h1>
      <p className="lede">Paste a study chat or upload an export from ChatGPT, Claude or Gemini. CoNote turns it into blocks your team can read, search and comment on.</p>
      <ol className="steps">{['Paste or upload', 'Review', 'Add to page'].map((s, i) => <li key={s} className={step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}>{s}</li>)}</ol>
      <div className="split">
        <div className="card">
          <label>Source<select value={src} onChange={e => setSrc(e.target.value)}><option value="chatgpt">ChatGPT</option><option value="claude">Claude</option><option value="gemini">Gemini</option></select></label>
          <label>Transcript<textarea rows={9} value={text} onChange={e => { setText(e.target.value); setName(''); setSelection(null); }} placeholder={'You: How does WebSocket presence work?\nAssistant: Presence is temporary state…'} /></label>
          <label>Or upload a file (.json or .md)<input type="file" accept=".json,.md,.markdown,.txt" onChange={file} /></label>
          {turns.length > 0 && <fieldset className="import-review">
            <legend>Review messages ({selectedTurns.length} of {turns.length} selected)</legend>
            <div className="import-review-actions"><button type="button" className="link" onClick={() => setSelection(turns.map((_, index) => index))}>Select all</button><button type="button" className="link" onClick={() => setSelection([])}>Clear</button></div>
            <div className="import-review-list">{turns.map((turn, index) => {
              const group = json ? preview?.conversations.find(item => item.start === index) : undefined;
              const range = group ? Array.from({ length: group.count }, (_, i) => group.start + i) : [];
              const allOn = range.every(i => selectedIndices.includes(i));
              return <div key={index} className="import-turn">
              {group && preview!.conversations.length > 1 && <p className="import-conversation"><b>{group.title}</b> <span>({group.count} messages)</span>
                <button type="button" className="link" onClick={() => setSelection(current => {
                  const base = current ?? turns.map((_, i) => i);
                  return allOn ? base.filter(i => !range.includes(i)) : [...new Set([...base, ...range])].sort((a, b) => a - b);
                })}>{allOn ? 'Remove conversation' : 'Add conversation'}</button></p>}
              <label><input type="checkbox" checked={selectedIndices.includes(index)} onChange={() => setSelection(current => {
              return toggleSelectedIndex(current ?? turns.map((_, itemIndex) => itemIndex), index, turns.length);
            })} /><span><b>{turn.role === 'user' ? 'You' : ({ chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' } as Record<string, string>)[src] ?? src}</b> {turn.content.slice(0, 240)}{turn.content.length > 240 ? '…' : ''}</span></label></div>;
            })}</div>
          </fieldset>}
          <label>Add to page<select value={pid || ''} onChange={e => setTarget(e.target.value)}>{pages.map(p => <option key={p.id} value={p.id}>{[...p.trail, p.title].join(' / ')}</option>)}</select></label>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn orange" disabled={!ready || !pid || busy || (turns.length > 0 && selectedTurns.length === 0)} onClick={submit}>{busy ? 'Adding…' : 'Add to page'}</button>
          {!pages.length && <p className="dim">Make a page first, then import a chat into it.</p>}
        </div>
        <aside className="preview"><span className="tag">{md ? 'Markdown' : src} import</span><h2>{ready ? first : 'Nothing to review yet'}</h2>
          <p>{ready ? (turns.length ? `${selectedTurns.length} of ${turns.length} messages selected` : 'File ready to import') : 'Paste a transcript to see what your team gets.'}</p></aside>
      </div>
      <ZipImport workspaceId={workspaceId} />
    </section>
  );
}

function WorkspaceApp({ user, signOut, onUserUpdated }: { user: UserSummary; signOut: () => void; onUserUpdated: (user: UserSummary) => void }) {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null), [selectedId, setSelectedId] = useState('');
  const [workspaceError, setWorkspaceError] = useState(''), [workspaceAttempt, retryWorkspaces] = useState(0);
  const [treeView, setTreeView] = useState<{ workspaceId: string; pages?: PageTreeNode[]; error?: string } | null>(null);
  const [pageScope, setPageScope] = useState<{ pageId: string; workspaceId?: string; title?: string; error?: string } | null>(null);
  const [pageAttempt, retryPage] = useState(0);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [favoritePageIds, setFavoritePageIds] = useState<string[]>([]);
  const [recentPageIds, setRecentPageIds] = useState<string[]>([]);
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});
  const notify = useToast();
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW_VIEW).matches);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [collapsed, setCollapsed] = useState(false);
  const [overlay, setOverlay] = useState<'navigation' | 'search' | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateId, setTemplateId] = useState(PAGE_TEMPLATES[0].id);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const [templatePageId, setTemplatePageId] = useState<string | null>(null);
  const [savedTemplates, setSavedTemplates] = useState<(PageTemplate & { createdBy?: string })[]>([]);
  const [templateName, setTemplateName] = useState('');
  const [movingPageId, setMovingPageId] = useState<string | null>(null);
  const [moveParentId, setMoveParentId] = useState('root');
  const [moveOrderIndex, setMoveOrderIndex] = useState('0');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState('');
  const dirty = useRef(false);
  const routePath = useHash(dirty);
  const route = matchRoute(routePath);
  const previousRoute = useRef(routePath);
  const mainRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const notifications = useNotifications(socket);
  const treeLoader = useRef<(() => Promise<void>) | null>(null);
  const ws = workspaces?.find(workspace => workspace.id === selectedId) ?? workspaces?.find(workspace => !workspace.isArchived) ?? workspaces?.[0];
  const workspaceId = ws?.id;
  const canEdit = !!ws?.role && ws.role !== 'guest' && !ws.isArchived;
  const pageId = route.name === 'page' ? route.params.id : null;
  const linkedPage = pageScope?.pageId === pageId ? pageScope : null;
  const [databases,setDatabases] = useState<Database[]>([]);
  useEffect(() => {
    if (!workspaceId || !socket) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        api.get<Database[]>('/workspaces/'+workspaceId+'/databases')
          .then(list => { if (alive) setDatabases(list); })
          .catch(error => { if (alive) notify(error.message, { tone:'error' }); });
      }, 150);
    };
    load();
    socket.on('connect',load);
    socket.on('server:database_updated',load);
    return () => {
      alive = false;
      clearTimeout(timer);
      socket.off('connect',load);
      socket.off('server:database_updated',load);
    };
  }, [workspaceId,socket]);
  async function newDatabase() {
    const name = prompt('Database name');
    if (!name || !canEdit) return;
    try {
      const db = await api.post<Database>('/workspaces/'+workspaceId+'/databases',{name});
      setDatabases(list => [...list.filter(d => d.id !== db.id),db]);
      go('/db/'+db.id);
    } catch (error) { notify(error.message, { tone:'error' }); }
  }
  const currentTree = treeView?.workspaceId === workspaceId ? treeView : null;
  const tree = currentTree?.pages ?? [];
  const activePageContext = pageId ? findPageContext(tree, pageId) : undefined;
  const hasWorkspaces = workspaces !== null;
  const viewTitle = pageId ? linkedPage?.title || route.title : route.title;
  const drawerOpen = narrow && overlay === 'navigation';

  const loadTemplates = async (id: string) => {
    // Templates once lived only in this browser; move any that remain to the server.
    const local = readSavedPageTemplates(user.id, id);
    if (local.length && canEdit) {
      for (const item of local) {
        if (item.blocks.length) await api.post(`/workspaces/${id}/templates`, { name: item.name, description: item.description.slice(0, 200), blocks: item.blocks });
        removeSavedPageTemplate(user.id, id, item.id);
      }
    }
    return api.get<PageTemplateRecord[]>(`/workspaces/${id}/templates`);
  };
  useEffect(() => {
    setSavedTemplates([]);
  }, [workspaceId]);
  useEffect(() => {
    if (!workspaceId || !templateOpen) return;
    let alive = true;
    loadTemplates(workspaceId).then(
      list => { if (alive) setSavedTemplates(list); },
      error => { if (alive) setTemplateError(`Could not load saved templates. ${error.message}`); }
    );
    return () => { alive = false; };
  }, [workspaceId, templateOpen]);

  const sidebarSync = useRef<ReturnType<typeof createSidebarSync> | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    const show = (value: SidebarPreferences) => {
      setClosed(new Set(value.collapsedPageIds));
      setFavoritePageIds(value.favoritePageIds);
      setRecentPageIds(value.recentPageIds);
    };
    const path = `/users/${workspaceId}/sidebar-preferences`;
    const sync = createSidebarSync({
      load: () => api.get<SidebarPreferencesResponse>(path),
      save: updates => api.patch(path, updates),
      cache: {
        read: () => readSidebarPreferences(user.id, workspaceId),
        write: value => writeSidebarPreferences(user.id, workspaceId, value)
      },
      onChange: show,
      onError: error => notify(`Sidebar preferences could not sync. ${error.message}`, { tone: 'error' })
    });
    sidebarSync.current = sync;
    show(sync.current());
    return () => { sidebarSync.current = null; void sync.dispose(); };
  }, [user.id, workspaceId]);

  useEffect(() => {
    if (!pageId || !workspaceId || linkedPage?.workspaceId !== workspaceId) return;
    sidebarSync.current?.update('recentPageIds', ids => recordRecentPage(ids, pageId));
  }, [pageId, workspaceId, linkedPage?.workspaceId, user.id]);

  useEffect(() => {
    const breakpoint = matchMedia(NARROW_VIEW);
    let frame = 0;
    const resize = () => {
      const hadSidebarFocus = document.getElementById('workspace-sidebar')?.contains(document.activeElement);
      setNarrow(breakpoint.matches);
      setOverlay(open => open === 'navigation' ? null : open);
      if (hadSidebarFocus) frame = requestAnimationFrame(() => menuRef.current?.focus());
    };
    breakpoint.addEventListener('change', resize);
    return () => { breakpoint.removeEventListener('change', resize); cancelAnimationFrame(frame); };
  }, []);
  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    addEventListener('online', markOnline);
    addEventListener('offline', markOffline);
    return () => { removeEventListener('online', markOnline); removeEventListener('offline', markOffline); };
  }, []);
  useEffect(() => { document.title = `${viewTitle} | CoNote`; }, [viewTitle]);
  useLayoutEffect(() => {
    if (previousRoute.current === routePath) return;
    previousRoute.current = routePath;
    setOverlay(null);
    const frame = requestAnimationFrame(() => {
      mainRef.current?.scrollTo(0, 0);
      mainRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [routePath]);

  useEffect(() => {
    setSocket(connectSocket());
    return closeSocket;
  }, []);
  useEffect(() => {
    let alive = true;
    setWorkspaceError('');
    (async () => {
      const list = await api.list<Workspace>('/workspaces?includeArchived=true');
      if (!alive) return;
      if (!list.length) list.push(await api.post<Workspace>('/workspaces', { name: `${user.fullName.split(' ')[0]}'s space` }));
      if (alive) {
        setWorkspaces(list);
        setSelectedId(id => list.some(workspace => workspace.id === id) ? id : (list.find(workspace => !workspace.isArchived) ?? list[0]).id);
      }
    })().catch(error => { if (alive) setWorkspaceError(error.message); });
    return () => { alive = false; };
  }, [workspaceAttempt, user.fullName]);

  useEffect(() => {
    if (!pageId || !hasWorkspaces) return;
    let alive = true;
    setPageScope(null);
    const current = () => alive && location.hash === `#/p/${pageId}`;
    (async () => {
      const page = await api.get<Page>(`/pages/${pageId}`);
      if (!current()) return;
      const workspace = await api.get<Workspace>(`/workspaces/${page.workspaceId}`);
      if (!current()) return;
      setWorkspaces(list => list.some(item => item.id === workspace.id)
        ? list.map(item => item.id === workspace.id ? workspace : item) : [...list, workspace]);
      setSelectedId(workspace.id);
      setPageScope({ pageId, workspaceId: workspace.id, title: page.title });
    })().catch(error => { if (current()) setPageScope({ pageId, error: error.message }); });
    return () => { alive = false; };
  }, [pageId, pageAttempt, hasWorkspaces]);

  useEffect(() => {
    if (!pageId || !workspaceId || linkedPage?.workspaceId !== workspaceId) return;
    const title = linkedPage.title ?? 'Untitled';
    const save = () => api.get<Block[]>(`/pages/${pageId}/blocks`).then(blocks => saveOfflinePage(user, {
      id: pageId, workspaceId, title, savedAt: new Date().toISOString(),
      blocks: blocks.map(({ id, type, content, properties }) => ({ id, type, content, properties }))
    })).catch(() => undefined);
    const timer = setTimeout(save, 1500);
    // Leaving the page refreshes the copy with what was just written.
    return () => { clearTimeout(timer); void save(); };
  }, [pageId, workspaceId, linkedPage?.workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      setCommentCounts({});
      return;
    }
    let alive = true;
    setCommentCounts({});
    api.get<Record<string, number>>(`/workspaces/${workspaceId}/comments/unresolved-counts`).then(
      counts => { if (alive) setCommentCounts(counts ?? {}); },
      () => { if (alive) setCommentCounts({}); }
    );
    return () => { alive = false; };
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId || !socket) return;
    let alive = true, request = 0;
    const load = async () => {
      const id = ++request;
      try {
        const pages = await api.get<PageTreeNode[]>(`/workspaces/${workspaceId}/page-tree`);
        if (alive && id === request) setTreeView({ workspaceId, pages });
      } catch (error) {
        if (alive && id === request) setTreeView({ workspaceId, error: error.message });
      }
    };
    const join = () => socket.timeout(5000).emit('client:join_workspace', { workspaceId }, (error: Error | null, result?: { ok: boolean }) => {
      if (alive && !error && result?.ok) void load();
    });
    const refreshTree = (event: { workspaceId: string }) => { if (event.workspaceId === workspaceId) void load(); };
    const updateCommentCounts = (event: { workspaceId: string; pageId: string; unresolvedThreads: number }) => {
      if (event.workspaceId !== workspaceId) return;
      setCommentCounts(map => ({ ...map, [event.pageId]: event.unresolvedThreads }));
    };
    const revoke = (event: ServerPermissionRevoked) => {
      if (event.workspaceId !== workspaceId || event.reason === 'PAGE_DELETED') return;
      if (event.reason === 'REMOVED_FROM_WORKSPACE') clearOfflineCopy(workspaceId);
      if (event.reason === 'REMOVED_FROM_WORKSPACE') setWorkspaces(list => list.filter(item => item.id !== workspaceId));
      retryWorkspaces(n => n + 1);
    };
    const events = ['created', 'updated', 'deleted', 'restored'].map(x => `server:page_${x}`);
    treeLoader.current = load;
    setTreeView({ workspaceId });
    socket.on('connect', join);
    socket.on('server:permission_revoked', revoke);
    socket.on('server:comment_counts_updated', updateCommentCounts);
    events.forEach(event => socket.on(event, refreshTree));
    if (socket.connected) join();
    void load();
    return () => {
      alive = false;
      treeLoader.current = null;
      socket.off('connect', join);
      socket.off('server:permission_revoked', revoke);
      socket.off('server:comment_counts_updated', updateCommentCounts);
      events.forEach(event => socket.off(event, refreshTree));
      if (socket.connected) socket.emit('client:leave_workspace', { workspaceId });
    };
  }, [workspaceId, socket]);
  useEffect(() => {
    if (!workspaceId) return;
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      setOverlay('search');
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [workspaceId]);

  useEffect(() => {
    const onShortcutHelp = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) return;
      if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    addEventListener('keydown', onShortcutHelp);
    return () => removeEventListener('keydown', onShortcutHelp);
  }, []);

  const toggle = (id: string) => sidebarSync.current?.update('collapsedPageIds', ids => toggleId(ids, id));
  const toggleFavorite = (id: string) => sidebarSync.current?.update('favoritePageIds', ids => toggleId(ids, id));
  const chooseWorkspace = (id: string) => {
    if (id === workspaceId || !confirmLeave(dirty)) return;
    dirty.current = false;
    treeLoader.current = null;
    setTreeView(null);
    setPageScope(null);
    setSelectedId(id);
    setOverlay(null);
    go('/');
  };
  const newPage = async (parent: string | null) => {
    const loader = treeLoader.current;
    if (!loader || !canEdit) return;
    const from = location.hash;
    try {
      const page = await api.post<Page>(`/workspaces/${workspaceId}/pages`, { title: 'Untitled', parentPageId: parent });
      if (loader !== treeLoader.current) return;
      void loader();
      if (location.hash === from) go(`/p/${page.id}`);
    } catch (error) { if (loader === treeLoader.current) notify(error.message, { tone: 'error' }); }
  };
  const openMovePage = (id: string) => {
    const page = flat(tree).find(item => item.id === id);
    if (!page) return;
    const siblings = page.parentPageId
      ? flat(tree).find(item => item.id === page.parentPageId)?.children ?? []
      : tree;
    const currentPosition = siblings.findIndex(item => item.id === id);
    setMovingPageId(id);
    setMoveParentId(page.parentPageId ?? 'root');
    setMoveOrderIndex(String(currentPosition < 0 ? siblings.length : currentPosition));
    setMoveError('');
  };
  const movingPage = movingPageId ? flat(tree).find(page => page.id === movingPageId) : undefined;
  const movingSubtreeIds = movingPage ? new Set([movingPage.id, ...flat(movingPage.children).map(page => page.id)]) : new Set<string>();
  const moveTargets = flat(tree).filter(page => !movingSubtreeIds.has(page.id));
  const moveDestinationParentId = moveParentId === 'root' ? null : moveParentId;
  const moveDestinationSiblings = (moveDestinationParentId
    ? flat(tree).find(page => page.id === moveDestinationParentId)?.children ?? []
    : tree).filter(page => page.id !== movingPageId);
  const submitPageMove = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit || !workspaceId || !movingPageId) return;
    const orderIndex = Number(moveOrderIndex);
    if (!Number.isInteger(orderIndex) || orderIndex < 0 || orderIndex > moveDestinationSiblings.length) {
      setMoveError(`Choose a position from 1 to ${moveDestinationSiblings.length + 1}.`);
      return;
    }
    setMoveBusy(true);
    setMoveError('');
    try {
      await api.post<Page>(`/pages/${movingPageId}/reorder`, {
        parentPageId: moveDestinationParentId,
        orderIndex
      });
      await treeLoader.current?.();
      setMovingPageId(null);
      notify('Page moved.');
    } catch (error) {
      setMoveError(error.message);
    } finally {
      setMoveBusy(false);
    }
  };
  const createFromTemplate = async () => {
    const template = [...PAGE_TEMPLATES, ...savedTemplates].find(item => item.id === templateId);
    if (!workspaceId || !canEdit || !template || templateBusy) return;
    setTemplateBusy(true);
    setTemplateError('');
    let createdPage: Page | undefined;
    try {
      createdPage = await api.post<Page>(`/workspaces/${workspaceId}/pages`, { title: template.name });
      for (const block of template.blocks) {
        await api.post<Block>(`/pages/${createdPage.id}/blocks`, { ...block, properties: block.properties ?? (block.type === 'checklist' ? { checked: false } : {}) });
      }
      void treeLoader.current?.();
      setTemplateOpen(false);
      go(`/p/${createdPage.id}`);
    } catch (error) {
      setTemplateError(createdPage
        ? `The page was created, but some starter blocks could not be added. Open the page to continue. ${error.message}`
        : error.message);
      if (createdPage) setTemplatePageId(createdPage.id);
    } finally { setTemplateBusy(false); }
  };
  const saveCurrentPageTemplate = async () => {
    if (!workspaceId || !pageId || !canEdit || !templateName.trim()) return;
    setTemplateBusy(true);
    setTemplateError('');
    try {
      const blocks = await api.get<Block[]>(`/pages/${pageId}/blocks`);
      if (!blocks.length) throw new Error('Add some content to the page first.');
      const created = await api.post<PageTemplateRecord>(`/workspaces/${workspaceId}/templates`, {
        name: templateName.trim().slice(0, 80),
        description: `Saved from ${linkedPage?.title || route.title}.`.slice(0, 200),
        blocks: toTemplateBlocks(blocks)
      });
      setSavedTemplates(list => [created, ...list]);
      setTemplateId(created.id);
      setTemplateName('');
    } catch (error) {
      setTemplateError(`Could not save this page as a template. ${error.message}`);
    } finally { setTemplateBusy(false); }
  };
  const selectedSaved = savedTemplates.find(template => template.id === templateId);
  const canDeleteTemplate = !!selectedSaved && canEdit && (selectedSaved.createdBy === user.id || ws?.role === 'owner' || ws?.role === 'admin');
  const deleteTemplate = async () => {
    if (!workspaceId || !selectedSaved || !window.confirm(`Delete the template “${selectedSaved.name}”?`)) return;
    setTemplateBusy(true);
    setTemplateError('');
    try {
      await api.del(`/workspaces/${workspaceId}/templates/${selectedSaved.id}`);
      setSavedTemplates(list => list.filter(item => item.id !== selectedSaved.id));
      setTemplateId(PAGE_TEMPLATES[0].id);
    } catch (error) {
      setTemplateError(error.message);
    } finally { setTemplateBusy(false); }
  };
  const reloadWorkspaces = () => retryWorkspaces(n => n + 1);
  const setPageCommentCount = (targetPageId: string, count: number) => {
    setCommentCounts(map => (map[targetPageId] === count ? map : { ...map, [targetPageId]: count }));
  };
  const openNotification = (notification: Notification) => {
    void notifications.markRead(notification);
    if (notification.pageId) {
      const params = new URLSearchParams();
      if (notification.blockId) params.set('block', notification.blockId);
      if (notification.commentId) params.set('comment', notification.commentId);
      const query = params.toString();
      go(`/p/${notification.pageId}${query ? `?${query}` : ''}`);
      return;
    }
    if (notification.workspaceId && notification.workspaceId !== workspaceId) {
      if (!confirmLeave(dirty)) return;
      dirty.current = false;
      treeLoader.current = null;
      setTreeView(null);
      setPageScope(null);
      setSelectedId(notification.workspaceId);
      go('/');
      return;
    }
    go('/');
  };
  const dismiss = () => setOverlay(null);
  const follow: FollowLink = event => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.currentTarget.hash === (location.hash || '#/')) dismiss();
  };
  const openSearch = () => setOverlay('search');
  const menuLabel = narrow ? 'Menu' : collapsed ? 'Show sidebar' : 'Hide sidebar';
  if (route.name === 'publicShare') return <Suspense fallback={<div className="splash">Opening shared page...</div>}><PublicSharePage token={route.params.token} user={user} /></Suspense>;
  const sidebar = <>
    <div className="side-header">
      <div className="side-brand">
        <a className="brand" href="#/" onClick={follow}><span className="logo" aria-hidden="true">c.</span> CoNote</a>
        {narrow && <button className="icon-button side-close" data-dialog-focus onClick={dismiss} aria-label="Close menu" title="Close menu"><Icon name="close" /></button>}
      </div>
      <div className="workspace-picker">
        <label htmlFor="workspace-select">Workspace</label>
        <div className="workspace-switch">
          <select id="workspace-select" value={workspaceId ?? ''} disabled={!ws} onChange={e => chooseWorkspace(e.target.value)}>
            {!ws && <option value="">{workspaceError ? 'Unavailable' : 'Loading...'}</option>}
            {workspaces?.map(item => <option key={item.id} value={item.id}>{item.name}{item.isArchived ? ' (archived)' : ''}</option>)}
          </select>
          <button className="icon-button refresh-workspaces" title="Refresh workspaces" aria-label="Refresh workspaces" onClick={reloadWorkspaces}><Icon name="refresh" /></button>
        </div>
        {workspaceError && <p className="err" role="alert">{workspaceError}</p>}
      </div>
      <button className="find" disabled={!ws} onClick={openSearch} aria-keyshortcuts="Control+K Meta+K"><Icon name="search" /> <span>Search</span><kbd aria-hidden="true">Ctrl K</kbd></button>
      <nav className="workspace-links" aria-label="Workspace sections">
        <a aria-current={route.name === 'overview' ? 'page' : undefined} href="#/" onClick={follow}><Icon name="overview" /> Overview</a>
        {ws && <a aria-current={route.name === 'board' ? 'page' : undefined} href="#/board" onClick={follow}><Icon name="board" /> Board</a>}
        {ws && <a aria-current={route.name === 'members' ? 'page' : undefined} href="#/members" onClick={follow}><Icon name="people" /> Members</a>}
        {ws && <a aria-current={route.name === 'settings' ? 'page' : undefined} href="#/settings" onClick={follow}><Icon name="settings" /> Settings</a>}
        {canEdit && <a aria-current={route.name === 'import' ? 'page' : undefined} href="#/import" onClick={follow}><Icon name="import" /> Chat import</a>}
        {ws && <a aria-current={route.name === 'activity' ? 'page' : undefined} href="#/activity" onClick={follow}><Icon name="refresh" /> Activity</a>}
        {ws && <a aria-current={route.name === 'trash' ? 'page' : undefined} href="#/trash" onClick={follow}><Icon name="trash" /> Trash</a>}
        <button className="shortcut-help-link" onClick={() => setShortcutsOpen(true)}><span aria-hidden="true">⌨</span> Keyboard shortcuts <kbd>?</kbd></button>
      </nav>
    </div>
    <nav className="page-nav" aria-labelledby="page-nav-heading">
      <div className="sec"><h2 id="page-nav-heading">Pages</h2>{canEdit && <div className="page-create-actions"><button className="icon-button" onClick={() => newPage(null)} title="Add page" aria-label="Add page"><Icon name="plus" /></button><button className="icon-button" onClick={() => { setTemplateError(''); setTemplatePageId(null); setTemplateOpen(true); }} title="New from template" aria-label="New page from template">✦</button></div>}</div>
      <div className="tree">
        {(() => {
          const allPages = flat(tree);
          const byId = new Map(allPages.map(page => [page.id, page]));
          const favorites = favoritePageIds.map(id => byId.get(id)).filter((page): page is Flat => !!page);
          const recents = recentPageIds.map(id => byId.get(id)).filter((page): page is Flat => !!page);
          return <>
            {favorites.length > 0 && <section className="sidebar-shortlist" aria-label="Favorites"><h2>Favorites</h2><ul>{favorites.map(page => <li key={page.id}><a href={`#/p/${page.id}`} onClick={follow} aria-current={pageId === page.id ? 'page' : undefined}><span aria-hidden="true">★</span><span>{page.title}</span></a><button className="icon-button" onClick={() => toggleFavorite(page.id)} aria-label={`Remove ${page.title} from favorites`} title="Remove from favorites">×</button></li>)}</ul></section>}
            {recents.length > 0 && <section className="sidebar-shortlist" aria-label="Recent pages"><h2>Recent</h2><ul>{recents.map(page => <li key={page.id}><a href={`#/p/${page.id}`} onClick={follow} aria-current={pageId === page.id ? 'page' : undefined}><span aria-hidden="true">◷</span><span>{page.title}</span></a><button className="icon-button favorite-toggle" onClick={() => toggleFavorite(page.id)} aria-label={`${favoritePageIds.includes(page.id) ? 'Remove' : 'Add'} ${page.title} ${favoritePageIds.includes(page.id) ? 'from' : 'to'} favorites`} title={favoritePageIds.includes(page.id) ? 'Remove favorite' : 'Add favorite'}>{favoritePageIds.includes(page.id) ? '★' : '☆'}</button></li>)}</ul></section>}
          </>;
        })()}
        {tree.length > 0 && <ul>{tree.map(n => <PageNode key={n.id} n={n} depth={0} active={pageId} {...{ closed, toggle, follow, commentCounts, toggleFavorite, favoriteIds: favoritePageIds }} favorite={favoritePageIds.includes(n.id)} add={canEdit ? newPage : undefined} movePage={canEdit ? openMovePage : undefined} />)}</ul>}
        {ws && !tree.length && <p className="tree-status" role="status">{currentTree?.pages ? 'No pages yet.' : currentTree?.error ? 'Could not load pages.' : 'Loading pages...'}</p>}
        {currentTree?.error && <button className="link" onClick={() => { void treeLoader.current?.(); }}>Retry pages</button>}
        <div className="sec"><h2>Databases</h2>{canEdit && <button className="icon-button" onClick={newDatabase} aria-label="New database"><Icon name="plus" /></button>}</div>
        {databases.filter(db => db.workspaceId === workspaceId).map(db => <a className="db-nav" key={db.id} href={'#/db/'+db.id} aria-current={route.params.id === db.id ? 'page' : undefined} onClick={follow}>▦ {db.name}</a>)}
      </div>
    </nav>
    <div className="me"><span className="av" aria-hidden="true" style={{ borderColor: user.color }}>{initials(user.fullName)}</span><span>{user.fullName}</span><button onClick={() => { if (confirmLeave(dirty)) signOut(); }}>Sign out</button></div>
  </>;

  return (
    <div className={`shell${!narrow && collapsed ? ' nav-collapsed' : ''}`}>
      <a className="skip-link" href="#workspace-content" onClick={e => { e.preventDefault(); mainRef.current?.focus({ preventScroll: true }); }}>Skip to content</a>
      {narrow ? <Dialog className="side drawer" id="workspace-sidebar" aria-label="Workspace navigation" open={drawerOpen} onDismiss={dismiss}>{sidebar}</Dialog>
        : <div className="side-frame" ref={element => { if (element) element.inert = collapsed; }}><aside className="side" id="workspace-sidebar" aria-label="Sidebar">{sidebar}</aside></div>}
      <div className="workspace-pane">
        <header className="workspace-bar">
          <button className="icon-button" ref={menuRef} aria-controls="workspace-sidebar" aria-expanded={narrow ? drawerOpen : !collapsed}
            aria-label={menuLabel} title={menuLabel} onClick={() => narrow ? setOverlay(drawerOpen ? null : 'navigation') : setCollapsed(value => !value)}><Icon name="panel" /></button>
          <div className="workspace-location"><span>Workspace</span><b>{ws?.name || 'CoNote'}</b></div>
          <NotificationsBell controller={notifications} onOpen={openNotification} onViewAll={() => go('/notifications')} />
          {!online && <span className="offline-status" role="status" aria-live="polite">Offline · page data and saving need a connection</span>}
          <button className="icon-button workspace-search" disabled={!ws} aria-label="Search" title="Search" onClick={openSearch} aria-keyshortcuts="Control+K Meta+K"><Icon name="search" /></button>
        </header>
        <main className="main" id="workspace-content" ref={mainRef} tabIndex={-1}>
          <Suspense fallback={<Skeleton label="Loading view..." lines={3} />}>
          {!ws || !socket ? <div className="dash">{workspaceError
            ? <><p role="alert">Could not load your workspaces. {workspaceError}</p><button className="btn dark" onClick={reloadWorkspaces}>Retry workspaces</button></>
            : <Skeleton label="Loading workspace..." lines={3} />}</div>
            : pageId ? linkedPage?.workspaceId === ws.id
              ? <Editor key={`${ws.id}:${pageId}`} pageId={pageId} ws={ws} user={user} go={go} dirty={dirty} socket={socket} pageTrail={activePageContext?.trail} pageSiblings={activePageContext?.siblings} commentCount={commentCounts[pageId] ?? 0} onCommentCountChange={setPageCommentCount} />
              : <div className="doc">{linkedPage
                ? <><p role="alert">{linkedPage.error || 'This page is no longer available in your workspaces.'}</p><button className="btn ghost" onClick={() => retryPage(n => n + 1)}>Retry page</button></>
                : <Skeleton label="Opening page..." lines={4} />}</div>
            : route.name === 'members' ? <Members key={ws.id} workspace={ws} currentUserId={user.id} />
            : route.name === 'import' ? (!currentTree?.pages
              ? <LoadingPages treeView={currentTree} />
              : !canEdit ? <p className="dash empty">This workspace is read-only.</p>
              : <Import key={ws.id} tree={tree} workspaceId={ws.id} />)
            : route.name === 'activity' ? <ActivityPage key={ws.id} workspace={ws} />
            : route.name === 'board' ? <BoardPage key={ws.id} workspace={ws} userId={user.id} />
            : route.name === 'invite' ? <AcceptInvite token={route.params.token} onAccepted={joined => {
              setSelectedId(joined);
              reloadWorkspaces();
              notify('You joined the workspace.');
              go('/');
            }} />
            : route.name === 'notifications' ? <NotificationsPage controller={notifications} onOpen={openNotification} />
            : route.name === 'trash' ? <TrashPage workspace={ws} socket={socket} />
            : route.name === 'database' || route.name === 'databaseView' || route.name === 'databaseRow'
              ? <Suspense fallback={<Skeleton label="Loading database" lines={3} />}>
                <DatabasePage key={ws.id+route.path} id={route.params.id} viewId={route.params.viewId} rowId={route.params.rowId}
                  {...{ws,user,dirty,socket,go}} />
              </Suspense>
            : route.name === 'settings' ? <SettingsPage key={ws.id} user={user} workspace={ws} onUserUpdated={onUserUpdated}
                onWorkspaceUpdated={updated => setWorkspaces(list => list?.map(item => item.id === updated.id ? updated : item) ?? [updated])} />
            : route.name === 'notFound' ? <NotFound path={route.path} />
            : !currentTree?.pages ? <LoadingPages treeView={currentTree} />
            : <Dashboard tree={tree} newPage={canEdit ? newPage : undefined} />}
          </Suspense>
        </main>
      </div>
      {ws && <Search key={ws.id} ws={ws} tree={tree} open={overlay === 'search'} close={dismiss} follow={follow} newPage={newPage} canCreate={canEdit} />}
      <Dialog className="dialog-card move-page-dialog" aria-labelledby="move-page-title" open={movingPageId !== null} onDismiss={() => { if (!moveBusy) setMovingPageId(null); }}>
        <div className="dialog-head"><div><p className="eyebrow">Page structure</p><h2 id="move-page-title">Move page</h2></div><button className="icon-button" data-dialog-focus disabled={moveBusy} aria-label="Close move page dialog" onClick={() => setMovingPageId(null)}>×</button></div>
        <form className="move-page-form" onSubmit={submitPageMove}>
          <p>Moving <strong>{movingPage?.title ?? 'page'}</strong></p>
          <label htmlFor="move-page-parent">Move under</label>
          <select id="move-page-parent" value={moveParentId} disabled={moveBusy} onChange={event => { setMoveParentId(event.target.value); setMoveOrderIndex('0'); }}>
            <option value="root">Workspace pages</option>
            {moveTargets.map(page => <option key={page.id} value={page.id}>{[...page.trail, page.title].join(' / ')}</option>)}
          </select>
          <label htmlFor="move-page-position">Position</label>
          <select id="move-page-position" value={moveOrderIndex} disabled={moveBusy} onChange={event => setMoveOrderIndex(event.target.value)}>
            {Array.from({ length: moveDestinationSiblings.length + 1 }, (_, index) => <option key={index} value={index}>{index + 1}{index === 0 ? ' · First' : index === moveDestinationSiblings.length ? ' · Last' : ''}</option>)}
          </select>
          {moveError && <p className="err" role="alert">{moveError}</p>}
          <div className="template-actions"><button type="button" className="btn ghost" disabled={moveBusy} onClick={() => setMovingPageId(null)}>Cancel</button><button type="submit" className="btn orange" disabled={moveBusy || !movingPage}>{moveBusy ? 'Moving…' : 'Move page'}</button></div>
        </form>
      </Dialog>
      <Dialog className="dialog-card shortcuts-dialog" aria-labelledby="shortcuts-title" open={shortcutsOpen} onDismiss={() => setShortcutsOpen(false)}>
        <div className="dialog-head"><div><p className="eyebrow">Keyboard help</p><h2 id="shortcuts-title">Shortcuts</h2></div><button className="icon-button" data-dialog-focus aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)}>×</button></div>
        <dl className="shortcut-list">
          <div><dt>Open search and actions</dt><dd><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></dd></div>
          <div><dt>Show this help</dt><dd><kbd>?</kbd></dd></div>
          <div><dt>Insert a block command</dt><dd><kbd>/</kbd> in an empty paragraph</dd></div>
        </dl>
        <p className="shortcut-note">Shortcuts are disabled while typing in a text field.</p>
      </Dialog>
      <OnboardingTour userId={user.id} />
      <Dialog className="template-dialog" aria-labelledby="template-title" open={templateOpen} onDismiss={() => { if (!templateBusy) setTemplateOpen(false); }}>
        <div className="dialog-head"><div><p className="eyebrow">Start with structure</p><h2 id="template-title">New from template</h2></div><button className="icon-button" data-dialog-focus disabled={templateBusy} aria-label="Close templates" onClick={() => setTemplateOpen(false)}>×</button></div>
        <div className="template-form">
          <label htmlFor="page-template">Choose a template</label>
          <select id="page-template" value={templateId} disabled={templateBusy} onChange={event => setTemplateId(event.target.value)}>
            {[...PAGE_TEMPLATES, ...savedTemplates].map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
          </select>
          <p>{[...PAGE_TEMPLATES, ...savedTemplates].find(template => template.id === templateId)?.description}</p>
          {canDeleteTemplate && <button type="button" className="link" disabled={templateBusy} onClick={() => void deleteTemplate()}>Delete this template</button>}
          {pageId && canEdit && <div className="save-template-form">
            <label htmlFor="save-template-name">Save this page as a template</label>
            <div><input id="save-template-name" maxLength={80} value={templateName} disabled={templateBusy} onChange={event => setTemplateName(event.target.value)} placeholder="Template name" /><button className="btn ghost" disabled={templateBusy || !templateName.trim()} onClick={() => void saveCurrentPageTemplate()}>Save</button></div>
            <small>Uses the last saved page content. Current unsaved editor changes are not included.</small>
          </div>}
          {templateError && <p className="err" role="alert">{templateError}</p>}
          <div className="template-actions">
            {templatePageId && <button className="btn ghost" onClick={() => { setTemplateOpen(false); go(`/p/${templatePageId}`); }}>Open partial page</button>}
            <button className="btn ghost" disabled={templateBusy} onClick={() => setTemplateOpen(false)}>Cancel</button>
            <button className="btn orange" disabled={templateBusy} onClick={() => void createFromTemplate()}>{templateBusy ? 'Creating…' : 'Create page'}</button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<UserSummary | null | undefined>(undefined);
  const [offline, setOffline] = useState<OfflineCopy | null>(null);
  const [attempt, reconnect] = useState(0);
  useEffect(() => {
    onAuthLost(() => { clearOfflineCopy(); setSession(null); setUser(null); });
    void refresh().then(async session => {
      // A failed refresh may only mean the server is unreachable.
      const copy = session ? null : readOfflineCopy();
      const unreachable = !!copy?.pages.length && !(await serverReachable());
      setOffline(unreachable ? copy : null);
      // A reachable server that refused the session means access has ended.
      if (copy && !unreachable) clearOfflineCopy();
      setUser(session?.user ?? null);
    });
  }, [attempt]);
  const signOut = async () => {
    try { await api.post('/auth/logout'); } catch {}
    clearOfflineCopy();
    setSession(null);
    setUser(null);
  };
  return (
    <ErrorBoundary>
      <ToastProvider>
        {user === undefined ? <div className="splash">Opening CoNote...</div>
          : !user && offline ? <Suspense fallback={<div className="splash">Opening saved pages...</div>}><OfflineReader copy={offline} onRetry={() => { setUser(undefined); reconnect(n => n + 1); }} /></Suspense>
          : !user ? <SignedOutView onAuth={setUser} />
          : <WorkspaceApp key={user.id} user={user} signOut={signOut} onUserUpdated={setUser} />}
      </ToastProvider>
    </ErrorBoundary>
  );
}
