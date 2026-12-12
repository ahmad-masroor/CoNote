import type { Block, InlineMarkRange } from '@conote/contracts';
import { isHistoryTransaction } from 'prosemirror-history';
import { Schema, type Mark, type Node as PMNode, type NodeSpec } from 'prosemirror-model';
import { Plugin, type Transaction } from 'prosemirror-state';

export type NoteBlock = Pick<Block, 'id' | 'type' | 'content' | 'properties'>;

type FontFamily = NonNullable<InlineMarkRange['font']>;
const fonts = { sans: 'sans-serif', serif: 'serif', mono: 'monospace' } as const;
const isFont = (value: unknown): value is FontFamily => value === 'sans' || value === 'serif' || value === 'mono';
const calloutType = (value: unknown) => value === 'warning' || value === 'tip' || value === 'caution' ? value : 'info';
const MAX_MARK_OFFSET = 50_000;
const MAX_MARK_RUNS = 128;

const block = { group: 'block', attrs: { id: { default: null }, properties: { default: {} } } };
const blockDOMAttrs = (node: PMNode) => ({
  class: `note-block note-${node.type.name}`,
  'data-b': typeof node.attrs.id === 'string' ? node.attrs.id : ''
});

function textBlock(tag: string, defining = true): NodeSpec {
  return { ...block, content: 'inline*', defining, parseDOM: [{ tag }], toDOM: node => [tag, blockDOMAttrs(node), 0] };
}

function listBlock(tag: 'ul' | 'ol'): NodeSpec {
  return {
    ...textBlock('li'),
    parseDOM: [{ tag: `${tag} > li` }],
    toDOM: node => [tag, blockDOMAttrs(node), ['li', 0]]
  };
}

export const noteSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      ...textBlock('p', false),
      parseDOM: [
        { tag: 'p', context: 'bullet_list/|numbered_list/|quote/|callout/', skip: true },
        { tag: 'p' }
      ]
    },
    heading_1: textBlock('h1'),
    heading_2: textBlock('h2'),
    heading_3: textBlock('h3'),
    bullet_list: listBlock('ul'),
    numbered_list: listBlock('ol'),
    checklist: {
      ...textBlock('div'),
      parseDOM: [{
        tag: 'div.note-checklist',
        getAttrs: dom => ({ properties: { checked: !!dom.querySelector(':scope > input[type="checkbox"][data-note-check]')?.hasAttribute('checked') } }),
        contentElement: dom => dom.querySelector<HTMLElement>(':scope > .note-checklist-text') ?? dom
      }],
      toDOM: node => ['div', blockDOMAttrs(node),
        ['input', {
          type: 'checkbox', 'data-note-check': '', 'aria-label': 'Done', contenteditable: 'false',
          checked: node.attrs.properties?.checked === true ? '' : null
        }],
        ['span', { class: 'note-checklist-text' }, 0]]
    },
    code_block: {
      ...block, content: 'text*', marks: '', code: true, defining: true,
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
      toDOM: node => ['pre', blockDOMAttrs(node), ['code', 0]]
    },
    quote: textBlock('blockquote'),
    divider: {
      ...block,
      attrs: { ...block.attrs, legacyContent: { default: '' } },
      parseDOM: [{ tag: 'hr' }],
      toDOM: node => ['hr', blockDOMAttrs(node)]
    },
    callout: {
      ...textBlock('aside'),
      parseDOM: [{ tag: 'aside', getAttrs: dom => ({ properties: { calloutType: calloutType(dom.getAttribute('data-callout-type')) } }) }],
      toDOM: node => ['aside', { ...blockDOMAttrs(node), 'data-callout-type': calloutType(node.attrs.properties?.calloutType) }, 0]
    },
    text: { group: 'inline' },
    hard_break: {
      inline: true, group: 'inline', selectable: false, linebreakReplacement: true,
      leafText: () => '\n', parseDOM: [{ tag: 'br' }], toDOM: () => ['br']
    }
  },
  marks: {
    bold: {
      parseDOM: [
        { tag: 'strong' },
        { tag: 'b', getAttrs: dom => dom.style.fontWeight === 'normal' ? false : null },
        { style: 'font-weight', getAttrs: value => /^(bold(er)?|[6-9]\d{2}|1000)$/.test(value) ? {} : false }
      ],
      toDOM: () => ['strong', 0]
    },
    italic: {
      parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
      toDOM: () => ['em', 0]
    },
    underline: {
      parseDOM: [
        { tag: 'u' },
        { style: 'text-decoration', getAttrs: value => value.split(/\s+/).includes('underline') ? {} : false },
        { style: 'text-decoration-line', getAttrs: value => value.split(/\s+/).includes('underline') ? {} : false }
      ],
      toDOM: () => ['u', 0]
    },
    font: {
      attrs: { family: { default: 'sans', validate: value => {
        if (!isFont(value)) throw new RangeError('Invalid note font family');
      } } },
      parseDOM: [
        { tag: 'span[data-note-font]', getAttrs: dom => {
          const family = dom.getAttribute('data-note-font');
          return isFont(family) ? { family } : false;
        } },
        { style: 'font-family', getAttrs: value => {
          const css = value.trim().toLowerCase();
          const family = css === fonts.sans ? 'sans' : css === fonts.serif ? 'serif' : css === fonts.mono ? 'mono' : null;
          return family ? { family } : false;
        } }
      ],
      toDOM: mark => {
        const family = isFont(mark.attrs.family) ? mark.attrs.family : 'sans';
        return ['span', { 'data-note-font': family, style: `font-family: var(--${family}, ${fonts[family]})` }, 0];
      }
    }
  }
});

export function toNoteDocument(blocks: readonly NoteBlock[]): PMNode {
  const { nodes, marks } = noteSchema;
  const children = blocks.map(({ id, type, content, properties: rawProperties }) => {
    const { inlineMarks, ...properties } = rawProperties ?? {};
    const attrs = { id, properties };
    if (type === 'divider') return nodes.divider.create({ ...attrs, legacyContent: content });
    if (type === 'code_block') return nodes.code_block.create(attrs, content ? noteSchema.text(content) : null);

    const inline: PMNode[] = [];
    const append = (text: string, styles?: Mark[]) => {
      text.split('\n').forEach((line, i) => {
        if (i) inline.push(nodes.hard_break.create(null, null, styles));
        if (line) inline.push(noteSchema.text(line, styles));
      });
    };
    const limit = Math.min(content.length, MAX_MARK_OFFSET);
    const ranges = Array.isArray(inlineMarks) ? inlineMarks.filter(range => range &&
      Number.isInteger(range.from) && Number.isInteger(range.to) && range.from >= 0 && range.from < range.to && range.to <= limit
    ).sort((a, b) => a.from - b.from) : [];
    let end = 0, count = 0;
    for (const { from, to, bold, italic, underline, font } of ranges) {
      if (count === MAX_MARK_RUNS) break;
      if (from < end) continue;
      const styles: Mark[] = [];
      if (bold === true) styles.push(marks.bold.create());
      if (italic === true) styles.push(marks.italic.create());
      if (underline === true) styles.push(marks.underline.create());
      if (isFont(font)) styles.push(marks.font.create({ family: font }));
      if (!styles.length) continue;
      append(content.slice(end, from));
      append(content.slice(from, to), styles);
      end = to;
      count++;
    }
    append(content.slice(end));
    return nodes[type].create(attrs, inline);
  });
  return nodes.doc.create(null, children.length ? children : nodes.paragraph.create());
}

export function fromNoteDocument(doc: PMNode): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  doc.forEach(node => {
    const { id } = node.attrs;
    // Unassigned nodes (including the empty-page placeholder) are not persistable until noteIds runs.
    if (typeof id !== 'string' || !id) return;
    const type = node.type.name as NoteBlock['type'];
    const { inlineMarks: _ignored, ...properties }: NoteBlock['properties'] = node.attrs.properties ?? {};
    const content = type === 'divider' ? node.attrs.legacyContent : node.textContent;
    const ranges: InlineMarkRange[] = [];
    if (type !== 'code_block' && type !== 'divider') node.forEach((inline, from) => {
      if (!inline.marks.length) return;
      const to = from + inline.nodeSize;
      const range: InlineMarkRange = { from, to };
      for (const mark of inline.marks) {
        const name = mark.type.name;
        if (name === 'bold' || name === 'italic' || name === 'underline') range[name] = true;
        if (name === 'font' && isFont(mark.attrs.family)) range.font = mark.attrs.family;
      }
      if (!(range.bold || range.italic || range.underline || range.font)) return;
      const prev = ranges.at(-1);
      if (prev?.to === from && prev.bold === range.bold && prev.italic === range.italic &&
          prev.underline === range.underline && prev.font === range.font) prev.to = to;
      else ranges.push(range);
    });
    if (ranges.length) properties.inlineMarks = ranges;
    blocks.push({ id, type, content, properties });
  });
  return blocks;
}

export const noteIds: Plugin = new Plugin({
  appendTransaction(transactions, oldState, state) {
    if (!transactions.some(tr => tr.docChanged)) return;
    const root: Transaction = transactions[0].getMeta('appendedTransaction') ?? transactions[0];
    const first = state.doc.firstChild;
    // Undo and remote snapshots can restore the virtual empty document without creating a block.
    if (state.doc.childCount === 1 && first.type === noteSchema.nodes.paragraph && first.attrs.id === null &&
        !first.content.size && (isHistoryTransaction(root) || root.getMeta('addToHistory') === false)) return;

    const keep = new Map<string, number>();
    const duplicates = new Set<string>();
    state.doc.forEach((node, pos) => {
      const { id } = node.attrs;
      if (typeof id !== 'string' || !id) return;
      if (keep.has(id)) duplicates.add(id);
      else keep.set(id, pos);
    });
    // Prefer the existing block when a duplicate was inserted ahead of it.
    if (duplicates.size) oldState.doc.forEach((node, pos) => {
      const { id } = node.attrs;
      if (!duplicates.has(id)) return;
      const mapped = transactions.reduce((at, tr) => tr.mapping.map(at, 1), pos);
      const after = state.doc.childAfter(mapped);
      if (after.offset === mapped && after.node?.attrs.id === id) {
        keep.set(id, mapped);
        duplicates.delete(id);
      }
    });

    let repair: Transaction | undefined;
    state.doc.forEach((node, pos) => {
      if (keep.get(node.attrs.id) === pos) return;
      let id: string;
      do id = crypto.randomUUID(); while (keep.has(id));
      keep.set(id, pos);
      (repair ??= state.tr).setNodeAttribute(pos, 'id', id);
    });
    return repair?.setStoredMarks(state.storedMarks);
  }
});
