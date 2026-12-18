import type { Block } from '@conote/contracts';
import './blockView.css';

export default function BlockView({ block }: { block: Block }) {
  const text = block.content || (block.type === 'divider' ? '' : '');
  switch (block.type) {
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
          <span aria-hidden="true">1. </span>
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
