import type { Block } from '@conote/contracts';
import './blockView.css';

/** Number of each numbered item within its run of consecutive numbered items. */
export function numberBlocks(blocks: Block[]): Map<string, number> {
  const numbers = new Map<string, number>();
  let run = 0;
  for (const block of blocks) {
    run = block.type === 'numbered_list' ? run + 1 : 0;
    if (run) numbers.set(block.id, run);
  }
  return numbers;
}

function safeUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export default function BlockView({ block, number = 1 }: { block: Block; number?: number }) {
  const text = block.content || (block.type === 'divider' ? '' : '');
  switch (block.type) {
    case 'table':
      return <table><caption>{text}</caption><tbody>{block.properties.grid?.map((row,i)=>
        <tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table>;
    case 'toggle':
      return <details><summary>{text||'Details'}</summary>{block.properties.children?.map((v,i)=><p key={i}>{v}</p>)}</details>;
    case 'columns':
      return <section><p>{text}</p>{block.properties.columns?.map((column,i)=><div key={i}>{column.map((v,j)=><p key={j}>{v}</p>)}</div>)}</section>;
    case 'image':
    case 'file':
      return <p className="bv-block">{text || block.properties.alt || block.properties.fileName || 'Attachment'}</p>;
    case 'embed':
    case 'bookmark': {
      const href = safeUrl(block.properties.url);
      return <p className="bv-block">{text} {href ? <a href={href} target="_blank" rel="noopener noreferrer">{href}</a> : block.properties.url}</p>;
    }
    case 'heading_1':
      return <h1 className="bv-block bv-h1">{text}</h1>;
    case 'heading_2':
      return <h2 className="bv-block bv-h2">{text}</h2>;
    case 'heading_3':
      return <h3 className="bv-block bv-h3">{text}</h3>;
    case 'bullet_list':
      return (
        <p className="bv-block bv-list">
          <span aria-hidden="true">• </span>
          {text}
        </p>
      );
    case 'numbered_list':
      return (
        <p className="bv-block bv-list">
          <span aria-hidden="true">{number}. </span>
          {text}
        </p>
      );
    case 'checklist':
      return (
        <p className="bv-block bv-list">
          <span aria-hidden="true">{block.properties?.checked ? '☑ ' : '☐ '}</span>
          {text}
        </p>
      );
    case 'code_block':
      return (
        <pre className="bv-block bv-code">
          <code>{text}</code>
        </pre>
      );
    case 'quote':
      return <blockquote className="bv-block bv-quote">{text}</blockquote>;
    case 'callout':
      return <aside className="bv-block bv-callout">{text}</aside>;
    case 'divider':
      return <hr className="bv-block bv-divider" />;
    default:
      return <p className="bv-block">{text}</p>;
  }
}
