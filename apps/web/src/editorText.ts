const textPadding = new WeakSet<Node>();

// Native plaintext editing can still create line containers and a trailing caret placeholder.
export function readEditorText(host: HTMLElement, expectedLength?: number): string {
  function read(parent: Node): string {
    let text = '', afterLine = false;
    for (const [index, node] of Array.from(parent.childNodes).entries()) {
      const line = node.nodeName === 'DIV' || node.nodeName === 'P';
      if (index && (line || afterLine) && (afterLine || !text.endsWith('\n'))) text += '\n';
      if (node.nodeName === 'BR') {
        if (node.nextSibling) text += '\n';
      } else if (node.nodeType === 3) text += node.nodeValue;
      else if (node.nodeType === 1) text += read(node);
      afterLine = line;
    }
    return text;
  }

  const text = read(host);
  let last = host.lastChild;
  while (last?.lastChild) last = last.lastChild;
  if (last?.nodeType !== 3 || !last.nodeValue.endsWith('\n')) return text;

  // Blink can use a newline text node (or merge it into pasted text) instead of a final BR.
  // Remember that node without changing it, so native undo/redo can restore the same DOM.
  if (expectedLength !== undefined) {
    const selection = host.ownerDocument.getSelection();
    if (text.length === expectedLength + 1 && selection?.isCollapsed && selection.anchorNode === last
      && selection.anchorOffset === last.nodeValue.length - 1) textPadding.add(last);
    else if (text.length === expectedLength) textPadding.delete(last);
  }
  return textPadding.has(last) ? text.slice(0, -1) : text;
}

export function expectedEditorLength(host: HTMLElement, event: InputEvent): number | undefined {
  if (event.isComposing) return;
  const inserted = event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph' ? '\n'
    : event.inputType === 'insertFromPaste' ? event.data ?? event.dataTransfer?.getData('text/plain') : undefined;
  if (inserted == null) return;
  const selection = host.ownerDocument.getSelection();
  if (!host.contains(selection?.anchorNode) || !host.contains(selection?.focusNode)) return;
  const length = readEditorText(host).length;
  return Math.max(0, length - selection.toString().length) + inserted.replace(/\r\n?/g, '\n').length;
}
