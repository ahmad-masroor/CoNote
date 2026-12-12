import { expect, it } from 'vitest';
import { expectedEditorLength, readEditorText } from './editorText';

type TextPart = { nodeName: string; nodeType: number; nodeValue: string | null; childNodes: TextPart[]; nextSibling?: TextPart; lastChild?: TextPart };
function element(nodeName: string, ...childNodes: TextPart[]): TextPart {
  childNodes.forEach((node, index) => { node.nextSibling = childNodes[index + 1]; });
  return { nodeName, nodeType: 1, nodeValue: null, childNodes, lastChild: childNodes.at(-1) };
}
const text = (nodeValue: string): TextPart => ({ nodeName: '#text', nodeType: 3, nodeValue, childNodes: [] });

it('keeps blank lines while ignoring the final caret placeholder in a line container', () => {
  const host = element('DIV', text('First'), element('DIV', element('BR')), element('DIV', text('Third'), element('BR')));
  expect(readEditorText(host as unknown as HTMLElement)).toBe('First\n\nThird');
});

it('does not save an extra caret newline or drop an intentional trailing newline', () => {
  const line = text('Last\n\n');
  const host = Object.assign(element('DIV', line), {
    ownerDocument: { getSelection: () => ({ isCollapsed: true, anchorNode: line, anchorOffset: 5 }) }
  }) as unknown as HTMLElement;
  expect(readEditorText(host, 5)).toBe('Last\n');
  expect(readEditorText(host)).toBe('Last\n');
  expect(readEditorText(host, 6)).toBe('Last\n\n');
});

it('computes paste length from the replacement selection with normalized line endings', () => {
  const line = text('First');
  const host = Object.assign(element('DIV', line), {
    contains: (node: TextPart) => node === line,
    ownerDocument: { getSelection: () => ({ anchorNode: line, focusNode: line, toString: () => 'First' }) }
  }) as unknown as HTMLElement;
  const event = { inputType: 'insertFromPaste', data: 'A\r\nB', isComposing: false } as InputEvent;
  expect(expectedEditorLength(host, event)).toBe(3);
});
