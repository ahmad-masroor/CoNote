import type { BlockProperties, BlockType } from '@conote/contracts';
import { sanitizeImportedText } from './sanitize.js';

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
