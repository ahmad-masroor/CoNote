import { parsePaste } from './NoteActions';
import { EmbedUrlSchema, PageBlockBatchSchema } from '@conote/contracts';
import { history, redo, undo } from 'prosemirror-history';
import { DOMParser } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { fromNoteDocument, noteIds, noteSchema, toNoteDocument, type NoteBlock } from './noteDocument';

const id = 'b79d8256-9730-4b4e-b4a2-dc581ec57072';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const paragraph = (content: string): NoteBlock => ({ id, type: 'paragraph', content, properties: {} });

it('round trips every block type and keeps legacy properties out of markup', () => {
  const types: NoteBlock['type'][] = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bullet_list',
    'numbered_list', 'checklist', 'code_block', 'quote', 'divider', 'callout'];
  const blocks: NoteBlock[] = types.map((type, i) => ({
    id: `${id.slice(0, -2)}${String(i).padStart(2, '0')}`,
    type,
    content: type === 'divider' ? '' : type === 'code_block' ? '  x\r\n\n  y\n' : '<literal>\n\ntext\n',
    properties: { checked: true, level: 2, language: 'ts', calloutType: 'warning', custom: { class: 'do not render' } }
  }));
  const doc = toNoteDocument(blocks);
  doc.check();
  expect(doc.childCount).toBe(types.length);
  expect(fromNoteDocument(doc)).toEqual(blocks);
  expect(doc.child(7).firstChild?.text).toBe(blocks[7].content);
  expect(doc.child(9).isLeaf).toBe(true);
  doc.forEach((node, _, i) => {
    const spec = node.type.spec.toDOM!(node);
    expect(spec[1]).toMatchObject({ class: `note-block note-${types[i]}`, 'data-b': blocks[i].id });
    expect(JSON.stringify(spec)).not.toContain('do not render');
  });
  expect(doc.child(6).type.spec.toDOM!(doc.child(6))[2]).toEqual(['input', expect.objectContaining({
    type: 'checkbox', 'data-note-check': '', checked: '', contenteditable: 'false'
  })]);
});

it('uses UTF-16 runs across hard breaks and normalizes malformed marks without changing text', () => {
  const content = 'a\u{1F642}\nxy\n';
  const block: NoteBlock = {
    ...paragraph(content),
    properties: {
      custom: ['untouched'],
      inlineMarks: [
        { from: 5, to: 7, underline: true },
        { from: 1, to: 4, bold: true, italic: true, font: 'mono' },
        { from: 3, to: 5, font: 'serif' },
        { from: 4, to: 5, font: 'url(evil)', bold: false },
        { from: -1, to: 5, italic: true },
        { from: 4, to: 9, italic: true },
        null
      ] as unknown as NoteBlock['properties']['inlineMarks']
    }
  };
  const doc = toNoteDocument([block]);
  const node = doc.firstChild!;
  doc.check();
  expect(node.content.size).toBe(content.length);
  expect(node.child(2).type).toBe(noteSchema.nodes.hard_break);
  expect(node.child(2).marks.map(mark => mark.type.name)).toEqual(['bold', 'italic', 'font']);
  expect(fromNoteDocument(doc)).toEqual([{
    ...block, properties: { custom: ['untouched'], inlineMarks: [
      { from: 1, to: 4, bold: true, italic: true, font: 'mono' },
      { from: 5, to: 7, underline: true }
    ] }
  }]);
  const nonText = toNoteDocument([
    { ...block, type: 'code_block' }, { ...block, type: 'divider', content: '' }
  ]);
  expect(fromNoteDocument(nonText).map(value => value.properties)).toEqual([{ custom: ['untouched'] }, { custom: ['untouched'] }]);
});

it('ignores pasted IDs and rejects unrecognized font attributes', () => {
  const span = {
    nodeType: 1, nodeName: 'SPAN', matches: (selector: string) => selector === 'span[data-note-font]',
    getAttribute: (name: string) => name === 'data-note-font' ? 'url(evil)' : null,
    firstChild: { nodeType: 3, nodeValue: 'pasted', nextSibling: null }, nextSibling: null
  };
  const dom = { firstChild: {
    nodeType: 1, nodeName: 'P', matches: (selector: string) => selector === 'p' || selector === 'p[data-b]',
    getAttribute: (name: string) => name === 'data-b' || name === 'id' ? id : null,
    firstChild: span, nextSibling: null
  } };
  const parsed = DOMParser.fromSchema(noteSchema).parse(dom as unknown as HTMLElement).firstChild!;
  expect(parsed.attrs.id).toBeNull();
  expect(parsed.textContent).toBe('pasted');
  expect(parsed.firstChild?.marks).toEqual([]);
});

it('keeps an empty page virtual and restores the same first ID on redo', () => {
  let state = EditorState.create({ doc: toNoteDocument([]), plugins: [history(), noteIds] });
  const dispatch = (tr: Transaction) => { state = state.apply(tr); };
  expect(state.doc.firstChild?.attrs.id).toBeNull();
  dispatch(state.tr.setSelection(TextSelection.create(state.doc, 1)));
  expect(fromNoteDocument(state.doc)).toEqual([]);

  dispatch(state.tr.insertText('first'));
  const first = fromNoteDocument(state.doc);
  expect(first[0].id).toMatch(uuid);
  expect(undo(state, dispatch)).toBe(true);
  expect(state.doc.firstChild?.attrs.id).toBeNull();
  expect(fromNoteDocument(state.doc)).toEqual([]);
  expect(redo(state, dispatch)).toBe(true);
  expect(fromNoteDocument(state.doc)).toEqual(first);

  dispatch(state.tr.replaceWith(0, state.doc.content.size, toNoteDocument([]).content).setMeta('addToHistory', false));
  expect(fromNoteDocument(state.doc)).toEqual([]);
});

it('repairs a copied ID without renaming the original or adding another undo event', () => {
  const doc = toNoteDocument([paragraph('original')]);
  let state = EditorState.create({ doc, plugins: [history(), noteIds] });
  const dispatch = (tr: Transaction) => { state = state.apply(tr); };
  const copy = noteSchema.nodes.paragraph.create(doc.firstChild!.attrs, noteSchema.text('copy'));
  dispatch(state.tr.insert(0, copy));
  const copied = fromNoteDocument(state.doc);
  expect(copied[0].id).toMatch(uuid);
  expect(copied[0].id).not.toBe(id);
  expect(copied[1]).toEqual(paragraph('original'));
  expect(undo(state, dispatch)).toBe(true);
  expect(fromNoteDocument(state.doc)).toEqual([paragraph('original')]);
  expect(undo(state, dispatch)).toBe(false);
  expect(redo(state, dispatch)).toBe(true);
  expect(fromNoteDocument(state.doc)).toEqual(copied);
});

it('round trips all extended blocks, grouped inline marks and structured properties',()=>{
 const types:NoteBlock['type'][]=['toggle','table','image','file','bookmark','embed','equation','columns','page_link','toc','database_view'];
 const blocks:NoteBlock[]=types.map(type=>({
   type,id:crypto.randomUUID(),content:'ab\ncd',properties:{children:['a'],grid:[['x']],columns:[['a'],['b']],
   inlineMarks:[{from:0,to:1,code:true,strike:true,link:'https://example.org',textColor:'#aa3322'},
     {from:1,to:2,math:true,highlight:'#abcabc',pageRef:'123456789012345678901234'}]}
 }));
 const doc=toNoteDocument(blocks);
 doc.check();
 expect(fromNoteDocument(doc)).toEqual(blocks);
});

it('converts plaintext Markdown and links while keeping embed origins bounded',()=>{
 const fragment=parsePaste('# Title\n- [x] Completed\nhttps://example.org/').content;
 expect(fragment.child(0).type.name).toBe('heading_1');
 expect(fragment.child(1).attrs.properties.checked).toBe(true);
 expect(fragment.child(2).firstChild?.marks[0].attrs.value).toBe('https://example.org/');
 expect(EmbedUrlSchema.safeParse('https://player.vimeo.com/video/100').success).toBe(true);
 expect(EmbedUrlSchema.safeParse('https://player.vimeo.com.example.org/video/100').success).toBe(false);
 expect(EmbedUrlSchema.safeParse('javascript:alert(0)').success).toBe(false);
});

it('keeps structured property edits in history and excludes remote transactions',()=>{
 const original:NoteBlock={id,type:'table',content:'Grid',properties:{grid:[['before']]}};
 let state=EditorState.create({doc:toNoteDocument([original, {...paragraph('Remote'),id:crypto.randomUUID()}]),plugins:[history(),noteIds]});
 const dispatch=(tr:Transaction)=>{state=state.apply(tr)};
 dispatch(state.tr.setNodeAttribute(0,'properties',{grid:[['after']]}));
 dispatch(state.tr.insertText('!',state.doc.content.size-1).setMeta('addToHistory',false));
 expect(undo(state,dispatch)).toBe(true);
 const [grid,remote]=fromNoteDocument(state.doc);
 expect(grid).toEqual(original);
 expect(remote.content).toBe('Remote!');
 expect(PageBlockBatchSchema.safeParse({batchId:crypto.randomUUID(),edits:[{...grid,kind:'update',expectedVersion:1}]}).success).toBe(true);
 expect(redo(state,dispatch)).toBe(true);
 expect(fromNoteDocument(state.doc)[0].properties.grid).toEqual([['after']]);
});
