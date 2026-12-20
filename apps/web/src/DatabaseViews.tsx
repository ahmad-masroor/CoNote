import { useEffect, useRef, useState } from 'react';
import type {
  DatabaseProperty as Column,
  DatabaseRow as Row,
  WorkspaceMember,
  ViewConfig
} from '@conote/contracts';
import { calculate, convert, daysFor, display, shiftDate, valueOf } from './databaseLogic';

export function Cell({
  row,
  c,
  members,
  edit
}: {
  row: Row;
  c: Column;
  members: WorkspaceMember[];
  edit?: (v: unknown) => void;
}) {
  const value = valueOf(row, c),
    text = display(value),
    name = c.name;
  const choices =
    c.type === 'person'
      ? members.map((m) => ({ name: m.userId, label: m.user?.fullName ?? m.userId, color: '' }))
      : (c.options?.map((o) => ({ ...o, label: o.name })) ?? []);
  if (['created', 'edited'].includes(c.type)) return <time>{new Date(text).toLocaleString()}</time>;
  if (!edit) return <span>{choices.find((o) => o.name === value)?.label ?? (text || '—')}</span>;
  if (c.type === 'checkbox')
    return (
      <input type="checkbox" aria-label={name} checked={!!value} onChange={(e) => edit(e.target.checked)} />
    );
  if (['select', 'status', 'person', 'multi-select'].includes(c.type)) {
    const multi = c.type === 'multi-select';
    return (
      <select
        aria-label={name}
        multiple={multi}
        style={{
          borderInlineStartColor: choices.find((o) => o.name === value)?.color,
          borderInlineStartWidth: 4
        }}
        value={multi ? (Array.isArray(value) ? value : []) : text}
        onChange={(e) =>
          edit(multi ? Array.from(e.target.selectedOptions, (o) => o.value) : e.target.value || null)
        }
      >
        {!multi && <option value="">No value</option>}
        {choices.map((o) => (
          <option key={o.name} value={o.name}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (c.type === 'date') {
    const [start, end = ''] = text.split(' / ');
    return (
      <details>
        <summary>{text || 'Set date'}</summary>
        <div className="db-range">
          <input
            type="date"
            aria-label={name + ' start'}
            value={start}
            onChange={(e) =>
              edit(!e.target.value ? null : end ? { start: e.target.value, end } : e.target.value)
            }
          />
          <input
            type="date"
            aria-label={name + ' end'}
            disabled={!start}
            min={start}
            value={end}
            onChange={(e) => edit(e.target.value ? { start, end: e.target.value } : start)}
          />
        </div>
      </details>
    );
  }
  return (
    <input
      aria-label={name}
      defaultValue={text}
      type={['url', 'email', 'number'].includes(c.type) ? c.type : 'text'}
      step="any"
      onBlur={(e) => {
        if (e.target.value !== text) edit(convert(c, e.target.value));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.currentTarget.value = text;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

type Props = {
  rows: Row[];
  columns: Column[];
  members: WorkspaceMember[];
  config: ViewConfig;
  type: string;
  readonly: boolean;
  save: (v: ViewConfig) => void;
  add: (values: Record<string, unknown>) => void;
  update: (r: Row, values: Record<string, unknown>, beforeId?: string | null) => void;
  duplicate: (r: Row) => void;
  remove: (r: Row) => void;
};
export function Views({
  rows,
  columns,
  members,
  config,
  type,
  readonly,
  save,
  add,
  update,
  duplicate,
  remove
}: Props) {
  const [anchor, setAnchor] = useState(new Date().toISOString().slice(0, 10));
  const visible = columns.filter((c) => !config.hidden?.includes(c.id));
  const group =
    columns.find((c) => c.id === config.group) ??
    (['kanban', 'chart'].includes(type)
      ? columns.find((c) => ['status', 'select', 'person'].includes(c.type))
      : undefined);
  const date = columns.find((c) => c.id === config.date) ?? columns.find((c) => c.type === 'date');
  const dated = date
    ? rows.map((r) => display(valueOf(r, date)).split(' / ')[0]).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    : [];
  const jumped = useRef(false);
  useEffect(() => {
    // Open the calendar where the data is when the current month is empty, instead of showing a blank grid.
    if (type !== 'calendar' || jumped.current || !dated.length) return;
    jumped.current = true;
    const today = new Date().toISOString().slice(0, 7);
    if (dated.some((day) => day.startsWith(today))) return;
    const gap = (day: string) => Math.abs(Date.parse(day) - Date.now());
    setAnchor([...dated].sort((a, b) => gap(a) - gap(b))[0]);
  }, [type, dated.length]);
  const buckets = new Map<string, Row[]>();
  if (group) {
    for (const key of group.type === 'person'
      ? members.map((m) => m.userId)
      : (group.options?.map((o) => o.name) ?? []))
      buckets.set(key, []);
    buckets.set('', []);
  }
  for (const row of rows) {
    const key = group ? display(valueOf(row, group)) : '';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }
  const label = (key: string) => members.find((m) => m.userId === key)?.user?.fullName ?? (key || 'No value');
  const open = (r: Row) => (
    <a className="db-open" href={'#/db/' + r.databaseId + '/r/' + r.id}>
      {display(r.properties.title) || 'Untitled'}
    </a>
  );
  function drop(e: React.DragEvent, values: (r: Row) => Record<string, unknown>, before?: string | null) {
    e.preventDefault();
    e.stopPropagation();
    const r = rows.find((r) => r.id === e.dataTransfer.getData('application/x-conote-row'));
    if (r && !readonly && before !== r.id) update(r, values(r), before);
  }
  const drag = (r: Row) => ({
    draggable: !readonly,
    onDragStart: (e: React.DragEvent) => e.dataTransfer.setData('application/x-conote-row', r.id)
  });
  if (type === 'calendar') {
    if (!date) return <p>Add a date property to schedule rows.</p>;
    function shift(step: number) {
      const d = new Date(anchor);
      if (config.week) d.setUTCDate(d.getUTCDate() + step * 7);
      else d.setUTCMonth(d.getUTCMonth() + step, 1);
      setAnchor(d.toISOString().slice(0, 10));
    }
    return (
      <>
        <div className="db-tools">
          <button onClick={() => shift(-1)}>Previous</button>
          <strong>{anchor.slice(0, 7)}</strong>
          <button onClick={() => shift(1)}>Next</button>
          <button onClick={() => setAnchor(new Date().toISOString().slice(0, 10))}>Today</button>
          {!readonly && (
            <button onClick={() => save({ week: !config.week })}>{config.week ? 'Month' : 'Week'}</button>
          )}
        </div>
        <div className="db-calendar">
          {daysFor(anchor, !!config.week).map((day) => (
            <section
              key={day}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => drop(e, (r) => ({ [date.id]: shiftDate(valueOf(r, date), day) }))}
            >
              <button
                disabled={readonly}
                aria-label={'Add on ' + day}
                onClick={() => add({ [date.id]: day })}
              >
                {new Date(day).toLocaleDateString(undefined, {
                  weekday: 'short',
                  day: 'numeric',
                  timeZone: 'UTC'
                })}
              </button>
              {rows
                .filter((r) => display(valueOf(r, date)).split(' / ')[0] === day)
                .map((r) => (
                  <div key={r.id} {...drag(r)}>
                    {open(r)}
                  </div>
                ))}
            </section>
          ))}
        </div>
      </>
    );
  }
  if (type === 'chart') {
    const entries = [...buckets].map(([k, items]) => ({ name: label(k), count: items.length })).filter((v) => v.count > 0);
    const max = Math.max(...entries.map((v) => v.count), 1);
    let offset = 0;
    return (
      <>
        {!readonly && (
          <select
            aria-label="Chart style"
            value={config.chart ?? 'bar'}
            onChange={(e) => save({ chart: e.target.value as ViewConfig['chart'] })}
          >
            <option>bar</option>
            <option>line</option>
            <option>pie</option>
          </select>
        )}
        <svg role="img" aria-label={'Row counts by group: ' + entries.map((v) => v.name + ' ' + v.count).join(', ')} viewBox="0 0 320 130" className="db-chart">
          {config.chart === 'line' ? (
            <>
            <polyline
              stroke="var(--teal)"
              fill="none"
              strokeWidth="2"
              points={entries
                .map((v, i) =>
                  [15 + (i * 290) / Math.max(1, entries.length - 1), 120 - (v.count / max) * 105].join(',')
                )
                .join(' ')}
            />
            {entries.map((v, i) => {
              const x = 15 + (i * 290) / Math.max(1, entries.length - 1), y = 120 - (v.count / max) * 105;
              return <g key={i}><circle cx={x} cy={y} r="3" fill="var(--teal)" /><text x={x} y={y - 6} textAnchor="middle" fontSize="9" fill="currentColor">{v.count}</text></g>;
            })}
            </>
          ) : (
            entries.map(({ name, count }, i) => {
              const color = 'hsl(' + i * 73 + ' 42% 40%)',
                share = (count / Math.max(1, rows.length)) * 100,
                start = offset;
              offset += share;
              return config.chart === 'pie' ? (
                <circle
                  key={i}
                  cx="160"
                  cy="65"
                  r="30"
                  pathLength="100"
                  strokeWidth="60"
                  fill="none"
                  stroke={color}
                  strokeDasharray={share + ' ' + (100 - share)}
                  strokeDashoffset={-start}
                >
                  <title>{name}</title>
                </circle>
              ) : (
                <g key={i}>
                  <rect
                    fill={color}
                    x={(i * 310) / entries.length + 5}
                    y={120 - (count / max) * 105}
                    width={270 / entries.length}
                    height={(count / max) * 105}
                  >
                    <title>{name}</title>
                  </rect>
                  <text x={(i * 310) / entries.length + 5 + 135 / entries.length} y={120 - (count / max) * 105 - 4} textAnchor="middle" fontSize="9" fill="currentColor">{count}</text>
                </g>
              );
            })
          )}
        </svg>
        {entries.map((v, i) => (
          <div key={i}>
            <span style={{ color: 'hsl(' + i * 73 + ' 42% 40%)' }}>●</span> {v.name} · {v.count}
          </div>
        ))}
      </>
    );
  }
  function table(items: Row[]) {
    return (
      <div className="db-scroll">
        <table
          onKeyDown={(e) => {
            if (!e.altKey || !e.key.startsWith('Arrow')) return;
            const td = (e.target as HTMLElement).closest('td');
            if (!td) return;
            const tr = td.parentElement as HTMLTableRowElement;
            const target =
              tr.closest('table').rows[
                tr.rowIndex + Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
              ]?.cells[td.cellIndex + Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')];
            target?.querySelector<HTMLElement>('a,input,select,summary')?.focus();
            e.preventDefault();
          }}
        >
          <thead>
            <tr>
              <th>Row</th>
              {visible.map((c) => (
                <th key={c.id}>
                  {c.name}
                  {!readonly && (
                    <input
                      type="range"
                      min={90}
                      max={600}
                      aria-label={'Width of ' + c.name}
                      defaultValue={config.widths?.[c.id] ?? 172}
                      onChange={(e) => {
                        e.currentTarget.parentElement.style.minWidth = e.target.value + 'px';
                      }}
                      onBlur={(e) => save({ widths: { ...config.widths, [c.id]: +e.target.value } })}
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((r, i) => (
              <tr
                key={r.id}
                {...drag(r)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => drop(e, () => ({}), r.id)}
              >
                <td>
                  <a className="db-open" href={'#/db/' + r.databaseId + '/r/' + r.id}>
                    Open ↗
                  </a>
                  {!readonly && (
                    <details>
                      <summary>Actions</summary>
                      <button onClick={() => duplicate(r)}>Duplicate</button>
                      <button disabled={!i} onClick={() => update(r, {}, items[i - 1].id)}>
                        Up
                      </button>
                      <button
                        disabled={i === items.length - 1}
                        onClick={() => update(r, {}, items[i + 2]?.id ?? null)}
                      >
                        Down
                      </button>
                      <button onClick={() => remove(r)}>Delete</button>
                    </details>
                  )}
                </td>
                {visible.map((c) => (
                  <td key={c.id} style={{ minWidth: config.widths?.[c.id] ?? 172 }}>
                    <Cell
                      key={r.version}
                      row={r}
                      c={c}
                      members={members}
                      edit={readonly ? undefined : (v) => update(r, { [c.id]: v })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>{items.length} rows</td>
              {visible.map((c) => {
                const op = config.calculations?.[c.id] ?? 'count';
                return (
                  <td key={c.id}>
                    {readonly ? (
                      op
                    ) : (
                      <select
                        aria-label={'Calculate ' + c.name}
                        value={op}
                        onChange={(e) =>
                          save({
                            calculations: {
                              ...config.calculations,
                              [c.id]: e.target.value as 'count' | 'sum' | 'average'
                            }
                          })
                        }
                      >
                        <option>count</option>
                        {c.type === 'number' && (
                          <>
                            <option>sum</option>
                            <option>average</option>
                          </>
                        )}
                      </select>
                    )}{' '}
                    {calculate(items, c, op)}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }
  if (!group && type === 'table') return table(rows);
  if (type === 'kanban' && !group) return <p>Add a status, select or person property to group cards.</p>;
  return (
    <div className={'db-' + type}>
      {[...buckets].map(([key, items]) => {
        const collapsed = config.collapsed ?? [],
          closed = collapsed.includes(key);
        const assign = () => (group ? { [group.id]: key || null } : {});
        return (
          <section key={key} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, assign, null)}>
            {group && (
              <button
                disabled={readonly}
                aria-expanded={!closed}
                onClick={() =>
                  save({ collapsed: closed ? collapsed.filter((k) => k !== key) : [...collapsed, key] })
                }
              >
                {closed ? '▸' : '▾'} {label(key)} · {items.length}
              </button>
            )}
            {!closed &&
              (type === 'table' ? (
                table(items)
              ) : (
                <div className="db-cards">
                  {items.map((r) => {
                    const cover = display(r.properties[config.cover]);
                    return (
                      <article
                        key={r.id}
                        {...drag(r)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => drop(e, assign, r.id)}
                      >
                        {type === 'gallery' && /^https?:\/\//i.test(cover) && (
                          <img src={cover} alt="" referrerPolicy="no-referrer" loading="lazy" />
                        )}
                        {open(r)}
                        {visible
                          .filter((c) => c.type !== 'title' && c.id !== group?.id)
                          .map((c) => (
                            <small key={c.id}>
                              {c.name} · <Cell c={c} row={r} members={members} />
                            </small>
                          ))}
                      </article>
                    );
                  })}
                </div>
              ))}
            {!readonly && group && <button onClick={() => add(assign())}>+ Add</button>}
          </section>
        );
      })}
    </div>
  );
}
