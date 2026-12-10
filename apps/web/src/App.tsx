import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { api, refresh, setSession, onAuthLost, connectSocket, closeSocket } from './api';
import type { Page, PageTreeNode, ServerPermissionRevoked, UserSummary, Workspace } from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import Editor from './Editor';
import Members from './Members';

const go = p => { location.hash = p; };
const ago = d => { const m = Math.round((Date.now() - new Date(d).getTime()) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
type Flat = PageTreeNode & { trail: string[] };
const flat = (t: PageTreeNode[], trail: string[] = []): Flat[] => t.flatMap(n => [{ ...n, trail }, ...flat(n.children || [], [...trail, n.title])]);
const initials = s => s.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
const SWATCH = ['#a58bf2', '#dbf26b', '#ff9b7a', '#e8dfca'];
const confirmLeave = (dirty: MutableRefObject<boolean>) => !dirty.current || window.confirm('Leave this page and discard unsaved block drafts?');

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
        <p className="brand"><span className="logo">c.</span> CoNote</p>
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

function Node({ n, depth, active, closed, toggle, add }) {
  const kids = n.children || [];
  return (<>
    <div className={`node ${active === n.id ? 'on' : ''}`} style={{ paddingLeft: 6 + depth * 14 }}>
      <button className="chev" onClick={() => toggle(n.id)} aria-label={closed.has(n.id) ? 'Expand' : 'Collapse'}>{kids.length ? (closed.has(n.id) ? '▸' : '▾') : '·'}</button>
      <a href={`#/p/${n.id}`}>{n.title}</a>
      {add && <button className="plus" title="Add subpage" aria-label={`Add subpage to ${n.title}`} onClick={() => add(n.id)}>+</button>}
    </div>
    {!closed.has(n.id) && kids.map(k => <Node key={k.id} n={k} depth={depth + 1} {...{ active, closed, toggle, add }} />)}
  </>);
}

function Search({ ws, close }) {
  const [q, setQ] = useState(''); const [r, setR] = useState<any[]>([]);
  useEffect(() => {
    if (!q.trim()) { setR([]); return; }
    const t = setTimeout(() => api.get(`/workspaces/${ws.id}/search?q=${encodeURIComponent(q.trim())}&limit=8`).then(setR).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="scrim" onMouseDown={close}>
      <div className="palette" onMouseDown={e => e.stopPropagation()}>
        <input autoFocus placeholder="Search pages and blocks" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Escape' && close()} />
        {r.map((x, i) => <a key={i} href={`#/p/${x.pageId}`} onClick={close}><b>{x.pageTitle}</b><span>{x.snippet}</span></a>)}
        {q.trim() && !r.length && <p className="empty">Nothing matches “{q}”.</p>}
      </div>
    </div>
  );
}

function Dashboard({ tree, newPage }) {
  const pages = flat(tree).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 8);
  return (
    <section className="dash">
      <p className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      <h1 className="display">Good work<br />starts here.</h1>
      <p className="lede">Pick up a thread, or start something worth keeping.</p>
      <div className="rowhead"><h2>Continue where you left off</h2>{newPage && <button className="btn dark" onClick={() => newPage(null)}>New page</button>}</div>
      {pages.length
        ? <ul className="recent">{pages.map((p, i) => (
            <li key={p.id}><a href={`#/p/${p.id}`}>
              <span className="chip" style={{ background: SWATCH[i % 4] }}>{p.title[0]}</span>
              <b>{[...p.trail, p.title].join(' / ')}</b><time>{ago(p.updatedAt)}</time>
            </a></li>))}</ul>
        : <p className="empty">{newPage ? 'No pages yet. Make your first page to get going.' : 'No pages in this workspace yet.'}</p>}
      {newPage && <a className="banner" href="#/import"><span>Good conversations deserve a home.</span><b>Import a chat</b></a>}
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

function Import({ tree }) {
  const pages = flat(tree);
  const [text, setText] = useState(''), [name, setName] = useState(''), [src, setSrc] = useState('chatgpt'), [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const md = /\.(md|markdown)$/i.test(name);
  const json = (() => { if (!/\.json$/i.test(name)) return null; try { return JSON.parse(text); } catch { return null; } })();
  const turns = md || json ? [] : parse(text);
  const ready = md ? text.trim() : json || turns.length;
  const pid = target || pages[0]?.id;
  const step = busy ? 3 : ready ? 2 : 1;
  const file = async e => { const f = e.target.files[0]; if (f) { setName(f.name); setText(await f.text()); } };
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      if (md) await api.post(`/pages/${pid}/import-markdown`, { content: text, fileName: name });
      else await api.post(`/pages/${pid}/import-ai-chat`, { sourceType: src, fileName: name || 'pasted-chat.json', data: json || { messages: turns } });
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
          <label>Transcript<textarea rows={9} value={text} onChange={e => { setText(e.target.value); setName(''); }} placeholder={'You: How does WebSocket presence work?\nAssistant: Presence is temporary state…'} /></label>
          <label>Or upload a file (.json or .md)<input type="file" accept=".json,.md,.markdown,.txt" onChange={file} /></label>
          <label>Add to page<select value={pid || ''} onChange={e => setTarget(e.target.value)}>{pages.map(p => <option key={p.id} value={p.id}>{[...p.trail, p.title].join(' / ')}</option>)}</select></label>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn orange" disabled={!ready || !pid || busy} onClick={submit}>{busy ? 'Adding…' : 'Add to page'}</button>
          {!pages.length && <p className="dim">Make a page first, then import into it.</p>}
        </div>
        <aside className="preview"><span className="tag">{md ? 'Markdown' : src} import</span><h3>{ready ? first : 'Nothing to review yet'}</h3>
          <p>{ready ? (turns.length ? `${turns.length} messages found` : 'File ready to import') : 'Paste a transcript to see what your team gets.'}</p></aside>
      </div>
    </section>
  );
}

function WorkspaceApp({ user, signOut }: { user: UserSummary; signOut: () => void }) {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null), [selectedId, setSelectedId] = useState('');
  const [workspaceError, setWorkspaceError] = useState(''), [workspaceAttempt, retryWorkspaces] = useState(0);
  const [treeView, setTreeView] = useState<{ workspaceId: string; pages?: PageTreeNode[]; error?: string } | null>(null);
  const [pageScope, setPageScope] = useState<{ pageId: string; workspaceId?: string; error?: string } | null>(null);
  const [pageAttempt, retryPage] = useState(0);
  const [closed, setClosed] = useState<Set<string>>(new Set()), [find, setFind] = useState(false), [nav, setNav] = useState(false), [toast, setToast] = useState('');
  const dirty = useRef(false);
  const route = useHash(dirty);
  const [socket, setSocket] = useState<Socket | null>(null);
  const treeLoader = useRef<(() => Promise<void>) | null>(null);
  const ws = workspaces?.find(workspace => workspace.id === selectedId) ?? workspaces?.find(workspace => !workspace.isArchived) ?? workspaces?.[0];
  const workspaceId = ws?.id;
  const canEdit = !!ws?.role && ws.role !== 'guest' && !ws.isArchived;
  const pageId = route.startsWith('/p/') ? route.slice(3) : null;
  const linkedPage = pageScope?.pageId === pageId ? pageScope : null;
  const currentTree = treeView?.workspaceId === workspaceId ? treeView : null;
  const tree = currentTree?.pages ?? [];
  const hasWorkspaces = workspaces !== null;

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
      setPageScope({ pageId, workspaceId: workspace.id });
    })().catch(error => { if (current()) setPageScope({ pageId, error: error.message }); });
    return () => { alive = false; };
  }, [pageId, pageAttempt, hasWorkspaces]);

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
    const revoke = (event: ServerPermissionRevoked) => {
      if (event.workspaceId !== workspaceId || event.reason === 'PAGE_DELETED') return;
      if (event.reason === 'REMOVED_FROM_WORKSPACE') setWorkspaces(list => list.filter(item => item.id !== workspaceId));
      retryWorkspaces(n => n + 1);
    };
    const events = ['created', 'updated', 'deleted', 'restored'].map(x => `server:page_${x}`);
    treeLoader.current = load;
    setTreeView({ workspaceId });
    setClosed(new Set());
    setFind(false);
    socket.on('connect', join);
    socket.on('server:permission_revoked', revoke);
    events.forEach(event => socket.on(event, refreshTree));
    if (socket.connected) join();
    void load();
    return () => {
      alive = false;
      treeLoader.current = null;
      socket.off('connect', join);
      socket.off('server:permission_revoked', revoke);
      events.forEach(event => socket.off(event, refreshTree));
      if (socket.connected) socket.emit('client:leave_workspace', { workspaceId });
    };
  }, [workspaceId, socket]);
  useEffect(() => {
    const k = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFind(true); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => setNav(false), [route]);

  const toggle = id => setClosed(c => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const chooseWorkspace = (id: string) => {
    if (id === workspaceId || !confirmLeave(dirty)) return;
    dirty.current = false;
    treeLoader.current = null;
    setTreeView(null);
    setPageScope(null);
    setSelectedId(id);
    setNav(false);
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
    } catch (error) { if (loader === treeLoader.current) setToast(error.message); }
  };
  const reloadWorkspaces = () => retryWorkspaces(n => n + 1);

  return (
    <div className={`shell ${nav ? 'nav-open' : ''}`}>
      <aside className="side" id="workspace-sidebar">
        <button className="link side-close" onClick={() => setNav(false)}>Close menu</button>
        <a className="brand" href="#/"><span className="logo">c.</span> CoNote</a>
        <div className="workspace-picker">
          <label htmlFor="workspace-select">Workspace</label>
          <div className="workspace-switch">
            <select id="workspace-select" value={workspaceId ?? ''} disabled={!ws} onChange={e => chooseWorkspace(e.target.value)}>
              {!ws && <option value="">{workspaceError ? 'Unavailable' : 'Loading...'}</option>}
              {workspaces?.map(item => <option key={item.id} value={item.id}>{item.name}{item.isArchived ? ' (archived)' : ''}</option>)}
            </select>
            <button className="link" aria-label="Refresh workspaces" onClick={reloadWorkspaces}>Refresh</button>
          </div>
          {workspaceError && <p className="err" role="alert">{workspaceError}</p>}
        </div>
        <button className="find" disabled={!ws} onClick={() => setFind(true)}>Search <kbd>Ctrl K</kbd></button>
        <nav>
          <a className={route === '/' ? 'on' : ''} href="#/">Overview</a>
          {ws && <a className={route === '/members' ? 'on' : ''} href="#/members">Members</a>}
          {canEdit && <a className={route === '/import' ? 'on' : ''} href="#/import">Chat import</a>}
        </nav>
        <div className="sec"><span>Pages</span>{canEdit && <button onClick={() => newPage(null)} title="New page" aria-label="Add page">+</button>}</div>
        <div className="tree">
          {tree.map(n => <Node key={n.id} n={n} depth={0} active={pageId} {...{ closed, toggle }} add={canEdit ? newPage : undefined} />)}
          {ws && !tree.length && <p className="tree-status">{currentTree?.pages ? 'No pages yet.' : currentTree?.error ? 'Could not load pages.' : 'Loading pages...'}</p>}
          {currentTree?.error && <button className="link" onClick={() => { void treeLoader.current?.(); }}>Retry pages</button>}
        </div>
        <div className="me"><span className="av" style={{ background: user.color }}>{initials(user.fullName)}</span><span>{user.fullName}</span><button onClick={() => { if (confirmLeave(dirty)) signOut(); }}>Sign out</button></div>
      </aside>
      <main className="main" onClick={() => nav && setNav(false)}>
        <button className="burger" onClick={e => { e.stopPropagation(); setNav(!nav); }} aria-label="Menu" aria-controls="workspace-sidebar" aria-expanded={nav}>☰</button>
        {!ws || !socket ? <div className="dash">{workspaceError
          ? <><p role="alert">Could not load your workspaces. {workspaceError}</p><button className="btn dark" onClick={reloadWorkspaces}>Retry workspaces</button></>
          : <p className="empty" role="status">Loading workspace...</p>}</div>
          : pageId ? linkedPage?.workspaceId === ws.id
            ? <Editor key={`${ws.id}:${pageId}`} pageId={pageId} ws={ws} user={user} go={go} dirty={dirty} socket={socket} />
            : <div className="doc">{linkedPage
              ? <><p role="alert">{linkedPage.error || 'This page is no longer available in your workspaces.'}</p><button className="btn ghost" onClick={() => retryPage(n => n + 1)}>Retry page</button></>
              : <p className="empty" role="status">Opening page...</p>}</div>
          : route === '/members' ? <Members key={ws.id} workspace={ws} />
          : route === '/import' && !canEdit ? <p className="dash empty">This workspace is read-only.</p>
          : !currentTree?.pages ? <p className="dash empty" role="status">{currentTree?.error || 'Loading pages...'}</p>
          : route === '/import' ? <Import tree={tree} />
          : <Dashboard tree={tree} newPage={canEdit ? newPage : undefined} />}
      </main>
      {find && ws && <Search key={ws.id} ws={ws} close={() => setFind(false)} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<UserSummary | null | undefined>(undefined);
  useEffect(() => {
    onAuthLost(() => { setSession(null); setUser(null); });
    void refresh().then(session => setUser(session?.user ?? null));
  }, []);
  const signOut = async () => {
    try { await api.post('/auth/logout'); } catch {}
    setSession(null);
    setUser(null);
  };
  if (user === undefined) return <div className="splash">Opening CoNote...</div>;
  if (!user) return <Auth onAuth={setUser} />;
  return <WorkspaceApp key={user.id} user={user} signOut={signOut} />;
}
