import { BlockTypeEnum, BlockPropertiesSchema, WebUrlSchema, type BlockProperties, type BlockType } from '@conote/contracts';
import { safeJsonParse, sanitizeImportedText } from './sanitize.js';

export interface ParsedBlockDraft {
  type: BlockType;
  content: string;
  properties: BlockProperties;
}

export function parseMarkdownToBlocks(rawMarkdown: string): ParsedBlockDraft[] {
  const normalized = rawMarkdown.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: ParsedBlockDraft[] = [];

  let paragraphLines: string[] = [];

  function flushParagraph(): void {
    if (paragraphLines.length === 0) return;
    const text = sanitizeImportedText(paragraphLines.join('\n'));
    paragraphLines = [];
    if (text.length > 0) {
      blocks.push({ type: 'paragraph', content: text, properties: {} });
    }
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      flushParagraph();
      i += 1;
      continue;
    }

    // CoNote exports include a readable fallback for other Markdown viewers.
    const metadata = /^<!--conote:([A-Za-z0-9_\-]+)-->$/.exec(trimmed);
    if (metadata && metadata[1].length <= 120000) {
      const data = safeJsonParse(Buffer.from(metadata[1], 'base64url').toString('utf8')) as ParsedBlockDraft;
      const end = lines.indexOf('<!--/conote-->', i + 1);
      const props = BlockPropertiesSchema.safeParse(data?.properties);
      const type = BlockTypeEnum.safeParse(data?.type);
      if (end !== -1 && type.success && props.success && typeof data.content === 'string' &&
          Buffer.byteLength(JSON.stringify(props.data)) <= 16384) {
        flushParagraph();
        blocks.push({type:type.data, content:sanitizeImportedText(data.content), properties:props.data});
        i = end + 1;
        continue;
      }
    }

    const link = /^(!?)\[([^\]]*)\]\((https?:\/\/[^\s]+)\)$/.exec(trimmed);
    if (link && WebUrlSchema.safeParse(link[3]).success) {
      flushParagraph();
      const label = sanitizeImportedText(link[2]);
      blocks.push({type:link[1] ? 'image' : 'bookmark', content:label, properties:{url:link[3],alt:label}});
      i++;
      continue;
    }
    if (trimmed === '$$' && lines.indexOf('$$', i + 1) > i) {
      flushParagraph();
      const end = lines.indexOf('$$', i + 1);
      blocks.push({type:'equation',content:sanitizeImportedText(lines.slice(i+1,end).join('\n')),properties:{}});
      i=end+1;
      continue;
    }
    if (trimmed.startsWith('|') && /^\s*\|[ :|-]+\|\s*$/.test(lines[i+1] ?? '')) {
      flushParagraph();
      const cells = (s:string) => s.trim().replace(/^\||\|$/g,'').split('|').slice(0,24).map(v=>sanitizeImportedText(v.trim(),2000));
      const grid = [cells(line)];
      i+=2;
      while (grid.length<100 && lines[i]?.trim().startsWith('|')) {
        const row = cells(lines[i++]);
        grid.push(grid[0].map((_,index)=>row[index]??''));
      }
      blocks.push({type:'table',content:'',properties:{grid,header:true}});
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      flushParagraph();
      const language = sanitizeImportedText(fenceMatch[1] ?? '', 64);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test((lines[i] ?? '').trim())) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push({
        type: 'code_block',
        content: sanitizeImportedText(codeLines.join('\n')),
        properties: language ? { language } : {}
      });
      continue;
    }

    // Headings (#, ##, ###)
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      flushParagraph();
      const level = hMatch[1].length as 1 | 2 | 3;
      const content = sanitizeImportedText(hMatch[2]);
      if (content.length > 0) {
        blocks.push({
          type: `heading_${level}` as BlockType,
          content,
          properties: { level }
        });
      }
      i += 1;
      continue;
    }

    // Horizontal divider
    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: 'divider', content: '', properties: {} });
      i += 1;
      continue;
    }

    // Checklist item
    const checkMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
    if (checkMatch) {
      flushParagraph();
      const checked = checkMatch[1].toLowerCase() === 'x';
      const content = sanitizeImportedText(checkMatch[2]);
      if (content.length > 0) {
        blocks.push({
          type: 'checklist',
          content,
          properties: { checked }
        });
      }
      i += 1;
      continue;
    }

    // Bullet list item
    const bulletMatch = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (bulletMatch) {
      flushParagraph();
      const content = sanitizeImportedText(bulletMatch[1]);
      if (content.length > 0) {
        blocks.push({ type: 'bullet_list', content, properties: {} });
      }
      i += 1;
      continue;
    }

    // Numbered list item
    const numMatch = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (numMatch) {
      flushParagraph();
      const content = sanitizeImportedText(numMatch[1]);
      if (content.length > 0) {
        blocks.push({ type: 'numbered_list', content, properties: {} });
      }
      i += 1;
      continue;
    }

    // Blockquote / GitHub callout
    if (trimmed.startsWith('>')) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const alertMatch = /^\[!(NOTE|TIP|WARNING|CAUTION|IMPORTANT)\]\s*/i.exec(
        quoteLines[0] ?? ''
      );
      if (alertMatch) {
        const rawType = alertMatch[1].toLowerCase();
        const calloutType =
          rawType === 'note' || rawType === 'important'
            ? 'info'
            : (rawType as 'info' | 'warning' | 'tip' | 'caution');
        quoteLines[0] = (quoteLines[0] ?? '').slice(alertMatch[0].length);
        const content = sanitizeImportedText(quoteLines.join('\n'));
        if (content.length > 0) {
          blocks.push({ type: 'callout', content, properties: { calloutType } });
        }
      } else {
        const content = sanitizeImportedText(quoteLines.join('\n'));
        if (content.length > 0) {
          blocks.push({ type: 'quote', content, properties: {} });
        }
      }
      continue;
    }

    paragraphLines.push(line);
    i += 1;
  }

  flushParagraph();
  return blocks;
}
