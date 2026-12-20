import { useState, useEffect, useRef } from 'react';
import {
  DatabaseViewTypeEnum,
  type Database,
  type DatabaseRow as Row,
  type DatabaseResult,
  type WorkspaceMember,
  type ViewConfig
} from '@conote/contracts';
import Editor, { type EditorProps } from './Editor';
import { api } from './api';
import { Skeleton, useToast } from './appShell';
import { Settings } from './DatabaseSettings';
import { Cell, Views } from './DatabaseViews';
import { serialize, parseCsv, convert } from './databaseLogic';
import './database.css';

type Props = Omit<EditorProps, 'pageId'> & { id: string; viewId?: string; rowId?: string };
export default function DatabasePage({ id, viewId, rowId, ...editor }: Props) {
  const { ws, socket, go } = editor;
  const [data, setData] = useState<DatabaseResult>();
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const [pages, setPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const path = '/databases/' + encodeURIComponent(id);
  const readonly = !ws.role || ws.role === 'guest' || ws.isArchived;
  const loading = useRef(false);
  async function fetchRows(count: number, all = false, selected = viewId) {
    let result: DatabaseResult;
    for (let i = 0; i < count; i++) {
      const params = new URLSearchParams({ limit: '100' });
      if (!all && selected) params.set('viewId', selected);
      if (result?.nextCursor) params.set('cursor', result.nextCursor);
      const part = await api.get<DatabaseResult>(path + '?' + params);
      if (i === 0 && !all && !selected && part.views.length) return fetchRows(count, false, part.views[0].id);
      result = { ...part, rows: [...(result?.rows ?? []), ...part.rows] };
      if (!result.nextCursor) break;
    }
    return result;
  }
  useEffect(() => {
    let alive = true;
    api
      .list<WorkspaceMember>('/workspaces/' + ws.id + '/members')
      .then((list) => {
        if (alive) setMembers(list);
      })
      .catch((e) => notify(e.message));
    return () => {
      alive = false;
    };
  }, [ws.id]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        let next: DatabaseResult;
        if (rowId) {
          const { database, row } = await api.get<{ database: Database; row: Row }>(
            path + '/rows/' + encodeURIComponent(rowId)
          );
          next = { database, rows: [row], views: [], total: 1, nextCursor: null };
        } else next = await fetchRows(pages);
        if (!alive) return;
        if (next.database.workspaceId !== ws.id)
          throw Error('Switch to the workspace containing this database.');
        setData(next);
        setError('');
      } catch (e) {
        if (alive) setError(e.message);
      }
    };
    void load();
    const reload = () => {
      if (!loading.current) refresh((n) => n + 1);
    };
    const changed = (e: { databaseId: string }) => {
      if (e.databaseId === id) reload();
    };
    socket.on('server:database_updated', changed);
    socket.on('connect', reload);
    return () => {
      alive = false;
      socket.off('server:database_updated', changed);
      socket.off('connect', reload);
    };
  }, [id, viewId, rowId, pages, revision, ws.id, socket]);
  async function run(work: () => Promise<unknown>) {
    if (loading.current) {
      notify('Save in progress. Retry after it finishes.');
      return;
    }
    loading.current = true;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      notify(e.message, { tone: 'error' });
    } finally {
      loading.current = false;
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  if (error && !data)
    return (
      <p role="alert" className="dash">
        {error}
      </p>
    );
  if (!data) return <Skeleton label="Loading database" lines={5} />;
  const { database, rows, views, total, nextCursor } = data;
  const columns = database.columns;
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const config: ViewConfig = view?.config ?? {};
  const update = (r: Row, properties: Record<string, unknown>, beforeId?: string | null) =>
    run(() => api.patch(path + '/rows/' + r.id, { properties, beforeId, expectedVersion: r.version }));
  const add = (properties: Record<string, unknown>) => run(() => api.post(path + '/rows', { properties }));
  const remove = (r: Row) => {
    if (confirm('Delete this row? Its page stays in the workspace.'))
      void run(async () => {
        await api.del(path + '/rows/' + r.id, { expectedVersion: r.version });
        if (rowId) go('/db/' + id);
      });
  };
  const duplicate = (r: Row) => run(() => api.post(path + '/rows', { duplicateId: r.id }));
  const save = (changes: ViewConfig) =>
    run(() => api.patch(path + '/views/' + view.id, { config: { ...config, ...changes } }));
  if (rowId) {
    const row = rows[0];
    return (
      <>
        <section className="db db-properties">
          <a className="db-open" href={'#/db/' + id}>
            ← {database.name}
          </a>
          {error && <p role="alert">{error}</p>}
          {columns.map((c) => (
            <label key={c.id}>
              {c.name}
              <Cell
                key={row.version}
                row={row}
                c={c}
                members={members}
                edit={readonly ? undefined : (v) => update(row, { [c.id]: v })}
              />
            </label>
          ))}
          {!readonly && (
            <div className="db-tools">
              <button onClick={() => duplicate(row)}>Duplicate</button>
              <button onClick={() => remove(row)}>Delete row</button>
              {!row.pageId && <button onClick={() => update(row, {})}>Create row page</button>}
            </div>
          )}
        </section>
        {row.pageId && <Editor key={row.pageId} {...editor} pageId={row.pageId} rowTitle={String(row.properties.title || 'Untitled')} />}
      </>
    );
  }
  function download(markdown: boolean) {
    void run(async () => {
      const all = await fetchRows(Infinity, true);
      const url = URL.createObjectURL(
        new Blob([serialize(columns, all.rows, markdown)], { type: 'text/plain;charset=utf-8' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = database.name + (markdown ? '.md' : '.csv');
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  async function importCsv(file: File) {
    if (file.size > 5000000) throw Error('CSV exceeds 5 MB.');
    const [names, ...records] = parseCsv(await file.text());
    if (!names?.length) throw Error('Missing CSV header');
    const fields = names.map((n) =>
      columns.find((c) => c.name.toLowerCase() === n.trim().toLowerCase() || c.id === n)
    );
    if (fields.some((c) => !c)) throw Error('Match CSV headers to property names before importing.');
    let added = 0;
    for (const values of records) {
      try {
        const properties = Object.fromEntries(
          fields.flatMap((c, i) =>
            ['created', 'edited'].includes(c.type) ? [] : [[c.id, convert(c, values[i] ?? '')]]
          )
        );
        await api.post(path + '/rows', { properties });
        added++;
      } catch (e) {
        throw Error(added + ' rows imported. Stopped at record ' + (added + 1) + '. ' + e.message);
      }
    }
    notify(added + ' rows imported.');
  }
  return (
    <section className="db">
      <p className="eyebrow">{ws.name}</p>
      <h1 className="display">{database.name}</h1>
      {error && <p role="alert">{error}</p>}
      <nav className="db-tools db-tabs" aria-label="Views">
        {views.map((v) => (
          <a
            key={v.id}
            aria-current={view?.id === v.id ? 'page' : undefined}
            href={'#/db/' + id + '/v/' + v.id}
          >
            {v.name}
          </a>
        ))}
        {!readonly && (
          <select
            value=""
            aria-label="New view"
            onChange={(e) => {
              const type = e.target.value,
                name = prompt('View name', type);
              if (name)
                void run(async () => {
                  const v = await api.post(path + '/views', { name, type });
                  go('/db/' + id + '/v/' + v.id);
                });
            }}
          >
            <option value="" disabled>
              + View
            </option>
            {DatabaseViewTypeEnum.options.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
      </nav>
      <div className="db-tools">
        {!readonly && (
          <button
            className="btn orange"
            onClick={() => {
              const title = prompt('Row name');
              if (title !== null) add({ title });
            }}
          >
            + New row
          </button>
        )}
        {!readonly && view && (
          <input
            type="search"
            aria-label="Search view"
            placeholder="Search view"
            key={config.search}
            defaultValue={config.search}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={(e) => {
              if (e.target.value !== (config.search ?? '')) save({ search: e.target.value });
            }}
          />
        )}
        <details>
          <summary>More</summary>
          <div className="db-tools">
            <button onClick={() => download(false)}>Export CSV</button>
            <button onClick={() => download(true)}>Markdown table</button>
            {!readonly && (
              <>
                <label>
                  Import CSV{' '}
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) => {
                      const file = e.target.files[0];
                      if (file) void run(() => importCsv(file));
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  onClick={() => {
                    const name = prompt('Database name', database.name);
                    if (name) void run(() => api.patch(path, { name }));
                  }}
                >
                  Rename database
                </button>
                {view && (
                  <button
                    onClick={() => {
                      const name = prompt('View name', view.name);
                      if (name) void run(() => api.patch(path + '/views/' + view.id, { name }));
                    }}
                  >
                    Rename view
                  </button>
                )}
                {views.length > 1 && (
                  <button
                    onClick={() => {
                      if (confirm('Delete this view?'))
                        void run(async () => {
                          await api.del(path + '/views/' + view.id);
                          go('/db/' + id);
                        });
                    }}
                  >
                    Delete view
                  </button>
                )}
                <button
                  onClick={() => {
                    if (confirm('Move database to trash?'))
                      void run(async () => {
                        await api.del(path);
                        go('/');
                      });
                  }}
                >
                  Move to trash
                </button>
              </>
            )}
          </div>
        </details>
        <span role="status">{busy ? 'Saving…' : rows.length + ' of ' + total + ' rows'}</span>
      </div>
      {!readonly && view && (
        <Settings
          columns={columns}
          config={config}
          save={save}
          schema={(columns) => run(() => api.patch(path, { columns }))}
        />
      )}
      <Views
        {...{ columns, rows, members, config, readonly, save, update, add, duplicate, remove }}
        type={view?.type ?? 'table'}
      />
      {nextCursor && <button onClick={() => setPages((p) => p + 1)}>Load more rows</button>}
    </section>
  );
}
