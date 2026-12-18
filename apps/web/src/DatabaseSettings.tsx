import { useState } from 'react';
import {
  PropertyTypeSchema,
  type DatabaseProperty as Column,
  type ViewConfig,
  type DatabaseFilter
} from '@conote/contracts';
import { Dialog } from './workspaceUI';

type SettingsProps = {
  columns: Column[];
  config: ViewConfig;
  save: (change: ViewConfig) => void;
  schema: (columns: Column[]) => void;
};
export function Settings({ columns, config, save, schema }: SettingsProps) {
  const [editing, setEditing] = useState<Column | null>(null);
  const groups = config.groups ?? [];
  const hidden = config.hidden ?? [];
  const existing = columns.find((c) => c.id === editing?.id);
  function move(i: number, delta: number) {
    const copy = [...columns];
    copy.splice(i + delta, 0, ...copy.splice(i, 1));
    schema(copy);
  }
  function filter(group: number, index: number, change: Partial<DatabaseFilter> | null) {
    save({
      groups: groups.map((g, i) =>
        i !== group
          ? g
          : {
              ...g,
              rules: change
                ? g.rules.map((r, j) => (j === index ? { ...r, ...change } : r))
                : g.rules.filter((_, j) => j !== index)
            }
      )
    });
  }
  const rule: DatabaseFilter = { field: 'title', op: 'contains', value: '' };
  return (
    <div className="db-settings">
      <details>
        <summary>Properties</summary>
        {columns.map((c, i) => (
          <div className="db-tools" key={c.id}>
            <input
              type="checkbox"
              checked={!hidden.includes(c.id)}
              aria-label={'Show ' + c.name}
              onChange={(e) =>
                save({ hidden: e.target.checked ? hidden.filter((k) => k !== c.id) : [...hidden, c.id] })
              }
            />
            <button onClick={() => setEditing(c)}>
              {c.name} · {c.type}
            </button>
            <button disabled={!i} aria-label={'Move ' + c.name + ' left'} onClick={() => move(i, -1)}>
              ←
            </button>
            <button
              disabled={i === columns.length - 1}
              aria-label={'Move ' + c.name + ' right'}
              onClick={() => move(i, 1)}
            >
              →
            </button>
            {c.type !== 'title' && (
              <button
                onClick={() =>
                  confirm('Delete ' + c.name + ' and its values?') &&
                  schema(columns.filter((col) => col !== c))
                }
              >
                Delete
              </button>
            )}
          </div>
        ))}
        <button onClick={() => setEditing({ id: 'p' + crypto.randomUUID(), name: '', type: 'text' })}>
          + Property
        </button>
      </details>
      <details>
        <summary>Filter & arrange</summary>
        <div className="db-tools">
          {(['sort', 'group', 'date', 'cover'] as const).map((key) => (
            <label key={key}>
              {key}{' '}
              <select
                value={config[key] ?? ''}
                onChange={(e) => save({ [key]: e.target.value || undefined })}
              >
                <option value="">None</option>
                {columns
                  .filter(
                    (c) =>
                      key === 'sort' ||
                      (key === 'group'
                        ? ['status', 'select', 'person'].includes(c.type)
                        : key === 'date'
                          ? c.type === 'date'
                          : c.type === 'url')
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              checked={!!config.descending}
              onChange={(e) => save({ descending: e.target.checked })}
            />{' '}
            Descending
          </label>
        </div>
        <label>
          Match groups{' '}
          <select
            value={config.mode ?? 'and'}
            onChange={(e) => save({ mode: e.target.value as ViewConfig['mode'] })}
          >
            <option value="and">All</option>
            <option value="or">Any</option>
          </select>
        </label>
        {groups.map((g, i) => (
          <fieldset key={i}>
            <legend>Group {i + 1}</legend>
            <select
              aria-label="Match rules"
              value={g.mode}
              onChange={(e) =>
                save({
                  groups: groups.map((v, j) => (i === j ? { ...v, mode: e.target.value as 'or' | 'and' } : v))
                })
              }
            >
              <option value="and">AND</option>
              <option value="or">OR</option>
            </select>
            {g.rules.map((r, j) => {
              const type = columns.find((c) => c.id === r.field)?.type;
              const date = ['date', 'created', 'edited'].includes(type);
              const ops = [
                'is',
                'isNot',
                'empty',
                'filled',
                ...(date || type === 'number' ? ['before', 'after'] : type === 'checkbox' ? [] : ['contains'])
              ];
              return (
                <div className="db-tools" key={j}>
                  <select
                    aria-label="Property"
                    value={r.field}
                    onChange={(e) => filter(i, j, { field: e.target.value, op: 'filled', value: '' })}
                  >
                    {columns.map((c) => (
                      <option value={c.id} key={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Operator"
                    value={r.op}
                    onChange={(e) => filter(i, j, { op: e.target.value as DatabaseFilter['op'] })}
                  >
                    {ops.map((o) => (
                      <option key={o} value={o}>
                        {type === 'number' && o === 'before'
                          ? '<'
                          : type === 'number' && o === 'after'
                            ? '>'
                            : o}
                      </option>
                    ))}
                  </select>
                  {!['empty', 'filled'].includes(r.op) && (
                    <input
                      aria-label="Filter value"
                      type={date ? 'date' : type === 'number' ? 'number' : 'text'}
                      key={String(r.value)}
                      defaultValue={String(r.value ?? '')}
                      onBlur={(e) => filter(i, j, { value: e.target.value })}
                    />
                  )}
                  <button onClick={() => filter(i, j, null)}>Remove</button>
                </div>
              );
            })}
            <button
              onClick={() =>
                save({ groups: groups.map((v, j) => (i === j ? { ...v, rules: [...v.rules, rule] } : v)) })
              }
            >
              + Rule
            </button>
            <button onClick={() => save({ groups: groups.filter((_, j) => j !== i) })}>Remove group</button>
          </fieldset>
        ))}
        <button onClick={() => save({ groups: [...groups, { mode: 'and', rules: [rule] }] })}>
          + Filter group
        </button>
      </details>
      {editing && (
        <Dialog open aria-label="Property" className="db-dialog" onDismiss={() => setEditing(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              schema(
                existing ? columns.map((c) => (c.id === editing.id ? editing : c)) : [...columns, editing]
              );
              setEditing(null);
            }}
          >
            <h2>{existing ? 'Edit property' : 'New property'}</h2>
            <label>
              Name{' '}
              <input
                autoFocus
                required
                maxLength={100}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </label>
            <label>
              Type{' '}
              <select
                disabled={!!existing}
                value={editing.type}
                onChange={(e) =>
                  setEditing({ ...editing, type: e.target.value as Column['type'], options: [] })
                }
              >
                {PropertyTypeSchema.options
                  .filter((t) => existing || t !== 'title')
                  .map((t) => (
                    <option key={t}>{t}</option>
                  ))}
              </select>
            </label>
            {['select', 'multi-select', 'status'].includes(editing.type) && (
              <>
                {editing.options?.map((o, i) => (
                  <div key={i} className="db-tools">
                    {(['name', 'color'] as const).map((k) => (
                      <input
                        key={k}
                        aria-label={'Option ' + k}
                        required
                        type={k === 'color' ? 'color' : 'text'}
                        value={o[k]}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            options: editing.options.map((v, j) =>
                              i === j ? { ...v, [k]: e.target.value } : v
                            )
                          })
                        }
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({ ...editing, options: editing.options.filter((_, j) => j !== i) })
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      options: [...(editing.options ?? []), { name: '', color: '#315d4a' }]
                    })
                  }
                >
                  + Option
                </button>
              </>
            )}
            <button className="btn orange">Save</button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
