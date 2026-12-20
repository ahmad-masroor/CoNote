import { useState, useEffect, useRef } from 'react';
import { Views } from './DatabaseViews';
import { createRoot } from 'react-dom/client';
import {
  EmbedUrlSchema,
  WebUrlSchema,
  type BlockProperties,
  type Database,
  type DatabaseResult,
  type Page,
  type BlockType
} from '@conote/contracts';
import type { Node as PMNode } from 'prosemirror-model';
import type { EditorView, NodeViewConstructor } from 'prosemirror-view';
import { api, downloadFile, uploadFile, connectSocket } from './api';

export const extras: [BlockType, string, string, string][] = [
  ['toggle', 'Toggle', '▸', 'Collapse child paragraphs'],
  ['table', 'Table', '▦', 'Build a simple grid'],
  ['image', 'Image', '▧', 'Upload a photo with a caption'],
  ['file', 'File', '⇧', 'Attach a document'],
  ['bookmark', 'Bookmark', '↗', 'Save a web address'],
  ['embed', 'Embed', '▷', 'YouTube or Vimeo player'],
  ['equation', 'Equation', '∑', 'Render TeX'],
  ['columns', 'Columns', '◫', 'Arrange text side by side'],
  ['page_link', 'Page link', '↳', 'Link a workspace page'],
  ['toc', 'Table of contents', '☰', 'List headings'],
  ['database_view', 'Database view', '▥', 'Create or link a database']
];

export function renderMath(element: HTMLElement, tex: string, displayMode: boolean) {
  void Promise.all([import('katex'), import('katex/dist/katex.min.css')])
    .then(([{ default: katex }]) => {
      if (element.isConnected)
        katex.render(tex, element, {
          displayMode,
          throwOnError: false,
          trust: false,
          maxSize: 15,
          maxExpand: 500
        });
    })
    .catch(() => {
      element.textContent = tex;
    });
}
function MathPreview({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    renderMath(ref.current, text, true);
  }, [text]);
  return <div ref={ref} className="math-preview" />;
}
type WidgetProps = {
  type: string;
  p: BlockProperties;
  pageId: string;
  workspaceId: string;
  text: string;
  view: EditorView;
  change: (patch: BlockProperties) => void;
  ro: boolean;
};

function Attachment({ p, pageId, type, change, ro }: WidgetProps) {
  const [url, setUrl] = useState('');
  const [message, status] = useState('');
  useEffect(() => {
    let alive = true,
      objectUrl = '';
    setUrl('');
    if (!p.assetId && type === 'image' && WebUrlSchema.safeParse(p.url).success) setUrl(p.url);
    if (p.assetId && /^[a-f0-9]{24}$/i.test(p.assetId))
      downloadFile('/pages/' + pageId + '/files/' + p.assetId)
        .then(({ blob }) => {
          if (!alive) return;
          if (type === 'image' && !/^image\/(png|gif|jpeg|webp)$/.test(blob.type))
            throw Error('Invalid image.');
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        })
        .catch((e) => {
          if (alive) status(e.message);
        });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [p.assetId, p.url, pageId, type]);
  return (
    <>
      {url &&
        (type === 'image' ? (
          <img
            referrerPolicy="no-referrer"
            src={url}
            alt={p.alt ?? ''}
            style={{ width: (p.width ?? 100) + '%' }}
          />
        ) : (
          <a download={p.fileName || 'Attachment'} href={url}>
            ↓ {p.fileName || 'Download'}
          </a>
        ))}
      {!ro && (
        <div className="widget-controls">
          <input
            aria-label={'Upload ' + type}
            type="file"
            accept={type === 'image' ? '.png,.jpeg,.jpg,.webp,.gif' : '.png,.jpeg,.jpg,.webp,.gif,.txt,.pdf'}
            onChange={async (e) => {
              const file = e.target.files[0];
              if (!file) return;
              status('Uploading…');
              try {
                const saved = await uploadFile(pageId, file);
                if (type === 'image' && !saved.mime.startsWith('image/')) throw Error('Choose an image.');
                change({ assetId: saved.id, fileName: file.name });
                status('');
              } catch (error) {
                status(error.message);
              }
            }}
          />
          {type === 'image' && (
            <>
              <input
                aria-label="Alternative text"
                placeholder="Alternative text"
                maxLength={500}
                value={p.alt ?? ''}
                onChange={(e) => change({ alt: e.target.value })}
              />
              <input
                aria-label="Image width"
                type="range"
                min="10"
                max="100"
                value={p.width ?? 100}
                onChange={(e) => change({ width: +e.target.value })}
              />
            </>
          )}
        </div>
      )}
      <span role="status">{message}</span>
    </>
  );
}

function Reference({ type, p, workspaceId, change, ro }: WidgetProps) {
  const [choices, setChoices] = useState<{ id: string; name: string }[]>([]);
  const [result, setResult] = useState<DatabaseResult>();
  const [error, fail] = useState('');
  const database = type === 'database_view',
    id = database ? p.databaseId : p.pageRef;
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const path = '/workspaces/' + workspaceId;
        const list = database
          ? await api.get<Database[]>(path + '/databases')
          : (await api.list<Page>(path + '/pages')).map((page) => ({ id: page.id, name: page.title }));
        if (!alive) return;
        setChoices(list);
        if (database && id && list.some((v) => v.id === id)) {
          const data = await api.get<DatabaseResult>(
            '/databases/' + id + '?limit=8' + (p.viewId ? '&viewId=' + encodeURIComponent(p.viewId) : '')
          );
          if (alive) setResult(data);
        }
        if (alive) fail('');
      } catch (e) {
        if (alive) fail(e.message);
      }
    };
    setResult(undefined);
    void refresh();
    const socket = connectSocket();
    const events = database
      ? ['server:database_updated', 'connect']
      : ['server:page_updated', 'server:page_created', 'connect'];
    events.forEach((name) => socket.on(name, refresh));
    return () => {
      alive = false;
      events.forEach((name) => socket.off(name, refresh));
    };
  }, [workspaceId, id, p.viewId, database]);
  const selected = choices.find((c) => c.id === id);
  const selectedView = result?.views.find((v) => v.id === p.viewId);
  const noop = () => {};
  return (
    <>
      {!ro && (
        <div className="widget-controls">
          <select
            aria-label={'Choose ' + type}
            value={id ?? ''}
            onChange={(e) =>
              change(
                database ? { databaseId: e.target.value, viewId: undefined } : { pageRef: e.target.value }
              )
            }
          >
            <option value="" disabled>
              Choose {database ? 'database' : 'page'}
            </option>
            {choices.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {database && (
            <button
              onClick={async () => {
                const name = prompt('Database name');
                if (!name) return;
                try {
                  const db = await api.post<Database>('/workspaces/' + workspaceId + '/databases', { name });
                  change({ databaseId: db.id, viewId: undefined });
                } catch (e) {
                  fail(e.message);
                }
              }}
            >
              New database
            </button>
          )}
          {result && (
            <select
              aria-label="Saved view"
              value={p.viewId ?? ''}
              onChange={(e) => change({ viewId: e.target.value || undefined })}
            >
              <option value="">All rows</option>
              {result.views.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {error && <span role="alert">{error}</span>}
      {selected && (
        <a href={database ? '#/db/' + id + (p.viewId ? '/v/' + p.viewId : '') : '#/p/' + id}>
          ↗ {selected.name}
        </a>
      )}
      {selected && result && (
        <div className="db widget-database">
          <Views
            rows={result.rows}
            columns={result.database.columns}
            members={[]}
            config={selectedView?.config ?? {}}
            type={selectedView?.type ?? 'table'}
            readonly
            save={noop}
            add={noop}
            update={noop}
            duplicate={noop}
            remove={noop}
          />
          {result.nextCursor && (
            <small>
              {result.rows.length} of {result.total} rows
            </small>
          )}
        </div>
      )}
    </>
  );
}

function Contents({ view }: WidgetProps) {
  const [headings, set] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    const refresh = () => {
      const next = [];
      view.state.doc.forEach((n) => {
        if (n.type.name.startsWith('heading_')) next.push({ id: n.attrs.id, label: n.textContent });
      });
      set(next);
    };
    refresh();
    view.dom.addEventListener('note-change', refresh);
    return () => view.dom.removeEventListener('note-change', refresh);
  }, [view]);
  return (
    <nav aria-label="Table of contents">
      <b>Contents</b>
      {headings.map((h) => (
        <button
          key={h.id}
          onClick={() =>
            view.dom.querySelector('[data-b="' + CSS.escape(h.id) + '"]')?.scrollIntoView({ block: 'center' })
          }
        >
          {h.label}
        </button>
      ))}
    </nav>
  );
}

function Grid({ p, change, ro }: WidgetProps) {
  const grid = p.grid ?? [
    ['', ''],
    ['', '']
  ];
  return (
    <div className="note-grid">
      <table>
        <tbody>
          {grid.map((row, i) => {
            const Tag = i === 0 && p.header ? 'th' : 'td';
            return (
              <tr key={i}>
                {row.map((text, j) => (
                  <Tag key={j}>
                    {ro ? (
                      text
                    ) : (
                      <input
                        aria-label={'Row ' + (i + 1) + ' column ' + (j + 1)}
                        value={text}
                        maxLength={2000}
                        onChange={(e) =>
                          change({
                            grid: grid.map((r, k) =>
                              k === i ? r.map((v, l) => (j === l ? e.target.value : v)) : r
                            )
                          })
                        }
                      />
                    )}
                  </Tag>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!ro && (
        <div className="widget-controls">
          <button
            disabled={grid.length === 100}
            onClick={() => change({ grid: [...grid, grid[0].map(() => '')] })}
          >
            + Row
          </button>
          <button disabled={grid.length === 1} onClick={() => change({ grid: grid.slice(0, -1) })}>
            − Row
          </button>
          <button
            disabled={grid[0].length === 24}
            onClick={() => change({ grid: grid.map((r) => [...r, '']) })}
          >
            + Column
          </button>
          <button
            disabled={grid[0].length === 1}
            onClick={() => change({ grid: grid.map((r) => r.slice(0, -1)) })}
          >
            − Column
          </button>
          <label>
            <input
              type="checkbox"
              checked={!!p.header}
              onChange={(e) => change({ header: e.target.checked })}
            />{' '}
            Header
          </label>
        </div>
      )}
    </div>
  );
}

function Children({ type, p, change, ro }: WidgetProps) {
  const toggle = type === 'toggle';
  const columns = toggle ? [p.children ?? ['']] : (p.columns ?? [[''], ['']]);
  const save = (updated: string[][]) => change(toggle ? { children: updated[0] } : { columns: updated });
  const drag = useRef<[number, number]>();
  function move(from: number, index: number, to: number) {
    const copy = columns.map((c) => [...c]);
    copy[to].push(...copy[from].splice(index, 1));
    save(copy);
  }
  const body = (
    <div className="note-columns">
      {columns.map((column, i) => (
        <div
          key={i}
          onDragOver={(e) => {
            if (drag.current) e.preventDefault();
          }}
          onDrop={(e) => {
            if (!drag.current || ro) return;
            e.preventDefault();
            move(...drag.current, i);
            drag.current = undefined;
          }}
        >
          {column.map((line, j) =>
            ro ? (
              <p key={j}>{line}</p>
            ) : (
              <div
                key={j}
                draggable={!toggle}
                onDragStart={() => (drag.current = [i, j])}
                onDragEnd={() => (drag.current = undefined)}
              >
                <textarea
                  aria-label={'Child ' + (j + 1)}
                  maxLength={4000}
                  value={line}
                  onChange={(e) =>
                    save(
                      columns.map((c, k) => (i === k ? c.map((v, l) => (j === l ? e.target.value : v)) : c))
                    )
                  }
                />
                {!toggle && <button onClick={() => move(i, j, (i + 1) % columns.length)}>Move →</button>}
                <button
                  aria-label="Delete child"
                  onClick={() => save(columns.map((c, k) => (k === i ? c.filter((_, l) => l !== j) : c)))}
                >
                  ×
                </button>
              </div>
            )
          )}
          {!ro && (
            <button
              disabled={column.length >= 100}
              onClick={() => save(columns.map((c, k) => (k === i ? [...c, ''] : c)))}
            >
              + Text
            </button>
          )}
        </div>
      ))}
    </div>
  );
  if (toggle)
    return (
      <details>
        <summary>Details</summary>
        {body}
      </details>
    );
  return (
    <>
      {body}
      {!ro && (
        <>
          <button disabled={columns.length >= 4} onClick={() => save([...columns, ['']])}>
            + Column
          </button>
          <button
            disabled={columns.length <= 2}
            onClick={() => save([...columns.slice(0, -2), columns.at(-2).concat(columns.at(-1))])}
          >
            Merge last column
          </button>
        </>
      )}
    </>
  );
}

function Widget(props: WidgetProps) {
  const { type, text, p, change, ro } = props;
  switch (type) {
    case 'table':
      return <Grid {...props} />;
    case 'toggle':
    case 'columns':
      return <Children {...props} />;
    case 'image':
    case 'file':
      return <Attachment {...props} />;
    case 'page_link':
    case 'database_view':
      return <Reference {...props} />;
    case 'toc':
      return <Contents {...props} />;
    case 'equation':
      return <MathPreview text={text} />;
    default: {
      const embed = type === 'embed',
        valid = (embed ? EmbedUrlSchema : WebUrlSchema).safeParse(p.url).success;
      return (
        <>
          {!ro && (
            <form
              className="widget-controls"
              onSubmit={(e) => {
                e.preventDefault();
                const input = e.currentTarget.elements.namedItem('url') as HTMLInputElement;
                if ((embed ? EmbedUrlSchema : WebUrlSchema).safeParse(input.value).success)
                  change({ url: input.value });
                else
                  alert(
                    embed
                      ? 'Use a youtube-nocookie.com/embed or player.vimeo.com/video URL.'
                      : 'Enter an HTTP or HTTPS URL.'
                  );
              }}
            >
              <input
                key={p.url}
                name="url"
                type="url"
                aria-label="Web address"
                defaultValue={p.url}
                placeholder="https://…"
              />
              <button>Set URL</button>
            </form>
          )}
          {valid &&
            (embed ? (
              <iframe
                loading="lazy"
                title={text || 'Video'}
                sandbox="allow-scripts allow-presentation"
                referrerPolicy="no-referrer"
                src={p.url}
              />
            ) : (
              <a href={p.url} target="_blank" rel="noopener noreferrer">
                ↗ {new URL(p.url).hostname} · {p.url}
              </a>
            ))}
        </>
      );
    }
  }
}

export function widgetViews(pageId: string, workspaceId: string) {
  const create: NodeViewConstructor = (original, view, getPos) => {
    let node = original;
    const dom = document.createElement('section'),
      contentDOM = document.createElement('div'),
      panel = document.createElement('div');
    dom.className = 'note-block note-widget note-' + node.type.name;
    panel.contentEditable = 'false';
    panel.className = 'widget-panel';
    contentDOM.className = 'widget-caption';
    contentDOM.dataset.placeholder = node.type.name === 'equation' ? 'Enter TeX' : 'Caption';
    dom.append(contentDOM, panel);
    const root = createRoot(panel);
    const change = (patch: BlockProperties) => {
      if (view.isDestroyed || !view.editable) return;
      const pos = getPos();
      if (pos == null) return;
      const current = view.state.doc.nodeAt(pos);
      if (current?.attrs.id !== node.attrs.id) return;
      view.dispatch(
        view.state.tr.setNodeAttribute(pos, 'properties', { ...current.attrs.properties, ...patch })
      );
    };
    function render(next: PMNode) {
      node = next;
      if (dom.dataset.b !== (node.attrs.id ?? '')) dom.dataset.b = node.attrs.id ?? '';
      dom.style.color = node.attrs.properties.color ?? '';
      root.render(
        <Widget
          p={node.attrs.properties}
          type={node.type.name}
          text={node.textContent}
          {...{ view, pageId, workspaceId, change }}
          ro={!view.editable}
        />
      );
    }
    render(node);
    return {
      dom,
      contentDOM,
      update(next) {
        if (next.type !== node.type) return false;
        render(next);
        return true;
      },
      stopEvent: (e) => panel.contains(e.target as Node),
      ignoreMutation: (m) => (m.type === 'attributes' && m.target === dom) || panel.contains(m.target),
      destroy: () => queueMicrotask(() => root.unmount())
    };
  };
  return Object.fromEntries(extras.map(([type]) => [type, create]));
}
