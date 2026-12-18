import { useCallback, useEffect, useState } from 'react';
import type {
  Database, EmptyTrashResult,
  PaginationMeta,
  PermanentDeletePageResult,
  TrashPageItem,
  Workspace
} from '@conote/contracts';
import type { Socket } from 'socket.io-client';
import { api } from './api';
import { EmptyState, Skeleton, useToast } from './appShell';
import './trash.css';

function formatDeletedAt(iso: string | null): string {
  if (!iso) return 'Unknown date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export default function TrashPage({
  workspace,
  socket
}: {
  workspace: Workspace;
  socket: Socket;
}) {
  const notify = useToast();
  const [databases,setDatabases] = useState<Database[]>([]);
  const [items, setItems] = useState<TrashPageItem[] | null>(null);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [emptying, setEmptying] = useState(false);
  const canRestore = workspace.role !== 'guest' && !workspace.isArchived;
  const canPurge =
    (workspace.role === 'owner' || workspace.role === 'admin') && !workspace.isArchived;

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setDatabases(await api.get<Database[]>('/workspaces/'+workspace.id+'/databases?trash=true'));
      const search = query ? `&q=${encodeURIComponent(query)}` : '';
      const response = await api.getWithMeta<TrashPageItem[], PaginationMeta>(
        `/workspaces/${workspace.id}/trash?page=${page}&limit=20${search}`
      );
      setItems(response.data);
      setMeta(response.meta);
      if (response.meta.totalPages > 0 && page > response.meta.totalPages) {
        setPage(response.meta.totalPages);
      }
    } catch (loadError) {
      setError((loadError as Error).message || 'Could not load trash.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [workspace.id, page, query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = (event?: { workspaceId?: string }) => {
      if (event?.workspaceId && event.workspaceId !== workspace.id) return;
      void load();
    };
    const onConnect = () => {
      void load();
    };
    socket.on('server:trash_updated', refresh);

    socket.on('server:page_restored', refresh);
    socket.on('server:page_deleted', refresh);
    socket.on('connect', onConnect);
    return () => {
      socket.off('server:trash_updated', refresh);
      socket.off('server:page_restored', refresh);
      socket.off('server:page_deleted', refresh);
      socket.off('connect', onConnect);
    };
  }, [socket, workspace.id, load]);

  async function restorePage(item: TrashPageItem) {
    if (!canRestore || busyId || emptying) return;
    setBusyId(item.id);
    try {
      await api.post(`/pages/${item.id}/restore`);
      notify(`Restored “${item.title}”.`);
      await load();
    } catch (restoreError) {
      notify((restoreError as Error).message || 'Could not restore the page.', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  async function deleteForever(item: TrashPageItem) {
    if (!canPurge || busyId || emptying) return;
    const subpages =
      item.descendantCount > 0
        ? ` and ${item.descendantCount} ${item.descendantCount === 1 ? 'subpage' : 'subpages'}`
        : '';
    if (
      !window.confirm(
        `Permanently delete “${item.title}”${subpages}? This cannot be undone.`
      )
    ) {
      return;
    }
    setBusyId(item.id);
    try {
      const result = await api.del<PermanentDeletePageResult>(`/pages/${item.id}/permanent`);
      notify(
        `Permanently deleted ${result.deletedPages} ${result.deletedPages === 1 ? 'page' : 'pages'}.`
      );
      await load();
    } catch (deleteError) {
      notify((deleteError as Error).message || 'Could not delete the page forever.', {
        tone: 'error'
      });
    } finally {
      setBusyId(null);
    }
  }

  async function emptyTrash() {
    if (!canPurge || emptying) return;
    if (!window.confirm('Permanently delete all pages and databases in trash? This cannot be undone.')) return;
    setEmptying(true);
    try {
      const result = await api.del<EmptyTrashResult>(`/workspaces/${workspace.id}/trash`);
      notify(
        result.hasMore
          ? `Removed ${result.deletedPages} pages; more remain in trash. Choose Empty trash again.`
          : `Removed ${result.deletedPages} ${result.deletedPages === 1 ? 'page' : 'pages'} from trash.`
      );
      await load();
    } catch (emptyError) {
      notify((emptyError as Error).message || 'Could not empty trash.', { tone: 'error' });
    } finally {
      setEmptying(false);
    }
  }

  return (
    <section className="dash trash-page">
      <p className="eyebrow">{workspace.name}</p>
      <h1 className="display">Trash</h1>
      <p className="lede">
        Deleted pages stay here for 30 days before automatic removal. Restore them, or permanently
        delete individual pages.
      </p>

      {databases.filter(db => db.name.toLowerCase().includes(query.toLowerCase())).map(db =>
        <div className="db-tools" key={db.id}>Database · {db.name}
          {canRestore && <button className="btn ghost" onClick={() => api.post('/databases/'+db.id+'/restore').then(load).catch(e => notify(e.message))}>Restore</button>}
          {canPurge && <button className="btn ghost" onClick={() => { if (confirm("Delete database and rows forever?")) void api.del("/databases/"+db.id+"/permanent").then(load).catch(e => notify(e.message)); }}>Delete forever</button>}
        </div>)}
      <div className="trash-controls">
        <label className="trash-search">
          Search trash
          <input
            type="search"
            maxLength={100}
            value={searchInput}
            placeholder="Search pages and databases"
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <div className="trash-actions">
          <button type="button" className="btn ghost" disabled={loading} onClick={() => void load()}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          {canPurge && (
            <button
              type="button"
              className="btn danger-solid"
              disabled={emptying || loading || (!items?.length && !databases.length)}
              onClick={() => void emptyTrash()}
            >
              {emptying ? 'Emptying…' : 'Empty trash'}
            </button>
          )}
        </div>
      </div>

      {!canRestore && (
        <p className="trash-note">Guests can view trash but cannot restore or permanently delete pages.</p>
      )}
      {canRestore && !canPurge && (
        <p className="trash-note">
          Only workspace owners and admins can permanently delete pages or empty trash.
        </p>
      )}

      {error && (
        <div className="trash-error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn ghost small" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      {!items ? (
        <Skeleton label="Loading trash..." lines={4} />
      ) : error && items.length === 0 ? null : items.length === 0 ? (
        <EmptyState
          title={query ? `No trashed pages match “${query}”.` : 'Trash is empty.'}
          description={
            query
              ? 'Try a different search or clear the search box.'
              : 'Deleted pages will appear here so you can restore them.'
          }
        />
      ) : (
        <ul className="trash-list">
          {items.map((item) => (
            <li key={item.id} className="trash-item">
              <div className="trash-item-main">
                <b>
                  {item.icon && <span aria-hidden="true">{item.icon} </span>}
                  {item.title}
                </b>
                <span className="trash-item-meta">
                  Deleted {formatDeletedAt(item.deletedAt)}
                  {item.descendantCount > 0 &&
                    ` · ${item.descendantCount} ${item.descendantCount === 1 ? 'subpage' : 'subpages'}`}
                </span>
              </div>
              <div className="trash-item-actions">
                {canRestore && (
                  <button
                    type="button"
                    className="btn ghost small"
                    disabled={busyId === item.id || emptying}
                    onClick={() => void restorePage(item)}
                  >
                    {busyId === item.id ? 'Working…' : 'Restore'}
                  </button>
                )}
                {canPurge && (
                  <button
                    type="button"
                    className="btn ghost small danger"
                    disabled={busyId === item.id || emptying}
                    onClick={() => void deleteForever(item)}
                  >
                    Delete forever
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {meta && meta.totalPages > 1 && (
        <nav className="trash-pagination" aria-label="Trash pages">
          <button
            type="button"
            className="btn ghost small"
            disabled={page <= 1 || loading}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Previous
          </button>
          <span>
            Page {meta.page} of {meta.totalPages} · {meta.total}{' '}
            {meta.total === 1 ? 'page' : 'pages'}
          </span>
          <button
            type="button"
            className="btn ghost small"
            disabled={!meta.hasMore || loading}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}
