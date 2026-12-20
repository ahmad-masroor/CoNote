import { useState, useEffect, useRef } from 'react';
import {
  WebUrlSchema,
  type WorkspaceMember,
  type Page,
  type BlockType,
  type Backlinks
} from '@conote/contracts';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { TextSelection } from 'prosemirror-state';
import { Slice, type Node as PMNode } from 'prosemirror-model';
import { api, uploadFile } from './api';
import { noteSchema, toNoteDocument, type NoteBlock } from './noteDocument';
import { renderMath } from './NoteWidgets';
import { Dialog } from './workspaceUI';

function selected(view: EditorView) {
  const { doc, selection } = view.state;
  const result: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => {
    if (
      pos <= selection.to &&
      pos + node.nodeSize > selection.from &&
      (selection.empty || pos < selection.to)
    )
      result.push({ node, pos });
  });
  return result;
}
export function moveBlock(view: EditorView, id: string, target: string, after = false) {
  if (!view.editable || id === target) return;
  const nodes: { node: PMNode; pos: number }[] = [];
  view.state.doc.forEach((node, pos) => nodes.push({ node, pos }));
  const first = nodes.find((n) => n.node.attrs.id === id),
    last = nodes.find((n) => n.node.attrs.id === target);
  if (!first || !last) return;
  const tr = view.state.tr.delete(first.pos, first.pos + first.node.nodeSize);
  const dest = tr.mapping.map(last.pos + (after ? last.node.nodeSize : 0));
  tr.insert(dest, first.node);
  view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(dest))).scrollIntoView());
  view.focus();
}
export function indent(view: EditorView, delta: number) {
  const items = selected(view).filter((r) =>
    ['bullet_list', 'numbered_list', 'checklist'].includes(r.node.type.name)
  );
  if (!items.length) return false;
  const tr = view.state.tr;
  for (const { node, pos } of items) {
    const p = node.attrs.properties;
    tr.setNodeAttribute(pos, 'properties', {
      ...p,
      indent: Math.max(0, Math.min(8, (Number(p.indent) || 0) + delta))
    });
  }
  view.dispatch(tr);
  return true;
}

export function Actions({
  view,
  comment,
  pageId
}: {
  view: EditorView;
  comment: (id: string) => void;
  pageId: string;
}) {
  const [link, setLink] = useState(false);
  const rows = selected(view),
    first = rows[0],
    last = rows.at(-1);
  if (!first) return null;
  const { state } = view,
    { selection } = state;
  const end = last.pos + last.node.nodeSize;
  function editLink(value: string) {
    const { from, to, $from, empty } = selection;
    const type = noteSchema.marks.link;
    const existing =
      type.isInSet($from.marks()) ??
      type.isInSet($from.nodeAfter?.marks ?? []) ??
      type.isInSet($from.nodeBefore?.marks ?? []);
    if (!empty) {
      style('link', value);
      return;
    }
    if (!existing) {
      if (value)
        view.dispatch(state.tr.replaceSelectionWith(noteSchema.text(value, [type.create({ value })]), false));
      return;
    }
    let left = from,
      right = to;
    while (left > $from.start()) {
      const node = state.doc.resolve(left).nodeBefore;
      if (!node || !existing.isInSet(node.marks)) break;
      left -= node.nodeSize;
    }
    while (right < $from.end()) {
      const node = state.doc.resolve(right).nodeAfter;
      if (!node || !existing.isInSet(node.marks)) break;
      right += node.nodeSize;
    }
    const tr = state.tr.removeMark(left, right, type);
    if (value) tr.addMark(left, right, type.create({ value }));
    view.dispatch(tr);
  }
  function act(key: string) {
    const tr = state.tr;
    if (key === 'delete') tr.delete(first.pos, end);
    if (key === 'duplicate')
      tr.insert(
        end,
        rows.map(({ node }) => node.type.create({ ...node.attrs, id: null }, node.content))
      );
    if (key === 'up' || key === 'down') {
      const neighbor =
        key === 'up' ? state.doc.resolve(first.pos).nodeBefore : state.doc.resolve(end).nodeAfter;
      if (!neighbor) return;
      const dest = key === 'up' ? first.pos - neighbor.nodeSize : first.pos + neighbor.nodeSize;
      tr.delete(first.pos, end).insert(
        dest,
        rows.map((r) => r.node)
      );
      tr.setSelection(TextSelection.near(tr.doc.resolve(dest)));
    }
    if (tr.docChanged) view.dispatch(tr.scrollIntoView());
    view.focus();
  }
  function style(name: string, value: string) {
    const { from, to, empty } = selection;
    const tr = state.tr,
      mark = noteSchema.marks[name];
    if (empty) {
      if (value) tr.addStoredMark(mark.create({ value }));
      else tr.removeStoredMark(mark);
    } else {
      tr.removeMark(from, to, mark);
      if (value) tr.addMark(from, to, mark.create({ value }));
    }
    view.dispatch(tr);
    view.focus();
  }
  return (
    <details className="note-actions">
      <summary>Actions {rows.length > 1 ? '· ' + rows.length + ' blocks' : ''}</summary>
      <div className="widget-controls">
        {['up', 'down', 'duplicate', 'delete'].map((key) => (
          <button key={key} onClick={() => act(key)}>
            {key}
          </button>
        ))}
        <button onClick={() => comment(first.node.attrs.id)}>Comment</button>
        <button
          onClick={() =>
            navigator.clipboard.writeText(
              location.href.split('#')[0] + '#/p/' + pageId + '?block=' + first.node.attrs.id
            )
          }
        >
          Copy block link
        </button>
        <button onClick={() => indent(view, -1)}>Outdent</button>
        <button onClick={() => indent(view, 1)}>Indent</button>
        <label>
          Block{' '}
          <input
            type="color"
            onChange={(e) => {
              const tr = state.tr;
              rows.forEach(({ node, pos }) =>
                tr.setNodeAttribute(pos, 'properties', { ...node.attrs.properties, color: e.target.value })
              );
              view.dispatch(tr);
            }}
          />
        </label>
        <label>
          Text <input type="color" onChange={(e) => style('textColor', e.target.value)} />
        </label>
        <label>
          Highlight{' '}
          <input type="color" defaultValue="#fee79a" onChange={(e) => style('highlight', e.target.value)} />
        </label>
        <button onClick={() => setLink(true)}>Link</button>
        <button
          onClick={() => {
            const tex = prompt('Inline TeX');
            if (tex)
              view.dispatch(
                state.tr.replaceSelectionWith(noteSchema.text(tex, [noteSchema.marks.math.create()]), false)
              );
          }}
        >
          Inline math
        </button>
        <input
          type="date"
          aria-label="Insert date"
          onChange={(e) => {
            const value = e.target.value;
            if (value)
              view.dispatch(
                state.tr.replaceSelectionWith(
                  noteSchema.text(value, [noteSchema.marks.date.create({ value })]),
                  false
                )
              );
          }}
        />
      </div>
      {link && (
        <Dialog open className="db-dialog" aria-label="Edit link" onDismiss={() => setLink(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const value = String(new FormData(e.currentTarget).get('url'));
              if (value && !WebUrlSchema.safeParse(value).success) return;
              editLink(value);
              setLink(false);
            }}
          >
            <label>
              Web address
              <input
                autoFocus
                name="url"
                type="url"
                pattern="https?://.+"
                defaultValue={noteSchema.marks.link.isInSet(selection.$from.marks())?.attrs.value}
              />
            </label>
            <button>Apply</button>
            <button
              type="button"
              onClick={() => {
                editLink('');
                setLink(false);
              }}
            >
              Remove link
            </button>
          </form>
        </Dialog>
      )}
    </details>
  );
}

export function Suggestions({ view, workspaceId }: { view: EditorView; workspaceId: string }) {
  const { selection } = view.state;
  const text = selection.$from.parent.textBetween(0, selection.$from.parentOffset);
  const match = selection.empty && /(?:^|\s)(@|\[\[)([^\n@\[\]]{0,48})$/.exec(text);
  const [choices, set] = useState<{ name: string; id: string; mark: string }[]>([]);
  const active = !!match;
  const list = useRef<HTMLDivElement>(null);
  const [selectionIndex, choose] = useState(0);
  const [dismissed, dismiss] = useState('');
  useEffect(() => {
    choose(0);
    dismiss('');
  }, [text]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (!list.current || e.isComposing) return;
      const buttons = list.current.querySelectorAll('button');
      if (!buttons.length) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const next = (selectionIndex + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
        choose(next);
        buttons[next].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') buttons[selectionIndex % buttons.length].click();
      else if (e.key === 'Escape') dismiss(text);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    view.dom.addEventListener('keydown', keys, true);
    return () => view.dom.removeEventListener('keydown', keys, true);
  }, [view, selectionIndex, text]);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const path = '/workspaces/' + workspaceId;
    void Promise.all([api.list<Page>(path + '/pages'), api.list<WorkspaceMember>(path + '/members')])
      .then(([pages, members]) => {
        if (alive)
          set([
            ...pages.map((p) => ({ name: p.title, id: p.id, mark: 'pageRef' })),
            ...members.map((m) => ({ name: m.user?.fullName ?? m.userId, id: m.userId, mark: 'mention' }))
          ]);
      })
      .catch(() => set([]));
    return () => {
      alive = false;
    };
  }, [workspaceId, active]);
  if (!match || text === dismissed) return null;
  const [, prefix, term] = match;
  const options = choices
    .filter(
      (c) => (prefix === '@' || c.mark === 'pageRef') && c.name.toLowerCase().includes(term.toLowerCase())
    )
    .slice(0, 10);
  return options.length ? (
    <div ref={list} className="note-block-suggestions" role="group" aria-label="Mention or link">
      {options.map((c, i) => (
        <button
          className={selectionIndex === i ? 'on' : ''}
          key={c.id}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const label = c.mark === 'mention' ? '@' + c.name : c.name;
            const node = noteSchema.text(label, [noteSchema.marks[c.mark].create({ value: c.id })]);
            view.dispatch(
              view.state.tr.replaceWith(selection.from - prefix.length - term.length, selection.from, [
                node,
                noteSchema.text(' ')
              ])
            );
            view.focus();
          }}
        >
          {c.mark === 'mention' ? '@' : '↗'} {c.name}
        </button>
      ))}
    </div>
  ) : null;
}

export function LinkedFrom({ pageId }: { pageId: string }) {
  const [links, set] = useState<Backlinks>([]);
  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .get<Backlinks>('/pages/' + pageId + '/backlinks')
        .then((rows) => {
          if (active) set(rows);
        })
        .catch(() => {});
    void load();
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
    };
  }, [pageId]);
  return links.length ? (
    <footer className="note-links">
      <h3>Linked from</h3>
      {links.map((p) => (
        <a key={p.id} href={'#/p/' + p.id}>
          {p.title}
        </a>
      ))}
    </footer>
  ) : null;
}

export const prefixes: Record<string, BlockType> = {
  '#': 'heading_1',
  '##': 'heading_2',
  '###': 'heading_3',
  '-': 'bullet_list',
  '1.': 'numbered_list',
  '[]': 'checklist',
  '>': 'quote',
  '```': 'code_block',
  '---': 'divider'
};
export function parsePaste(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const drafts: NoteBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i],
      type: BlockType = 'paragraph';
    if (line.startsWith('```')) {
      type = 'code_block';
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      line = code.join('\n');
    } else {
      const task = /^[-*] \[([xX ])\] (.*)$/.exec(line);
      if (task) {
        drafts.push({
          id: crypto.randomUUID(),
          type: 'checklist',
          content: task[2],
          properties: { checked: task[1] !== ' ' }
        });
        continue;
      }
      const prefix = line.split(' ')[0];
      if (Object.hasOwn(prefixes, prefix)) {
        type = prefixes[prefix];
        line = line.slice(prefix.length + 1);
      }
    }
    const properties = WebUrlSchema.safeParse(line).success
      ? { inlineMarks: [{ from: 0, to: line.length, link: line }] }
      : {};
    drafts.push({ type, content: line, id: crypto.randomUUID(), properties });
  }
  const content = toNoteDocument(drafts).content;
  return drafts.every((d) => d.type === 'paragraph') ? Slice.maxOpen(content) : new Slice(content, 0, 0);
}

export function mathDecorations(doc: PMNode) {
  const items: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !noteSchema.marks.math.isInSet(node.marks)) return;
    items.push(
      Decoration.widget(
        pos + node.nodeSize,
        () => {
          const span = document.createElement('span');
          renderMath(span, node.textContent, false);
          return span;
        },
        { key: 'tex:' + node.textContent }
      )
    );
  });
  return DecorationSet.create(doc, items);
}
export async function insertAttachment(
  view: EditorView,
  pageId: string,
  file: File,
  pos: number,
  fail: (msg: string) => void
) {
  const anchor = view.state.doc.resolve(pos);
  const id = anchor.depth ? anchor.node(1).attrs.id : null;
  try {
    const result = await uploadFile(pageId, file);
    if (view.isDestroyed || !view.editable) return;
    const node = noteSchema.nodes[result.mime.startsWith('image/') ? 'image' : 'file'].create({
      id: crypto.randomUUID(),
      properties: { assetId: result.id, fileName: file.name, alt: '' }
    });
    let at = view.state.doc.content.size;
    view.state.doc.forEach((n, offset) => {
      if (n.attrs.id === id) at = offset + n.nodeSize;
    });
    const tr = view.state.tr.insert(at, node);
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))).scrollIntoView());
  } catch (error) {
    fail(error.message);
  }
}
