import type {Block} from '@conote/contracts';
import {serializeBlocksToMarkdown} from '../exports/exports.service.js';
import { describe, expect, it } from 'vitest';
import { parseAiChatToBlocks, parseAiChatTurns } from './parsers/aiChat.parser.js';
import { parseMarkdownToBlocks } from './parsers/markdown.parser.js';
import {
  assertSafeObjectStructure,
  safeJsonParse,
  sanitizeImportedText
} from './parsers/sanitize.js';

describe('Import parsers & sanitization', () => {
  it('parses Markdown headings, lists, checklists, quotes, callouts, dividers, and code blocks', () => {
    const md = [
      '# Architecture Overview',
      '',
      'Intro paragraph text.',
      '',
      '## Key Decisions',
      '',
      '- Bullet one',
      '1. Step one',
      '- [x] Completed item',
      '- [ ] Pending item',
      '',
      '> Plain blockquote',
      '',
      '> [!WARNING] Watch out for version conflicts',
      '',
      '```ts',
      'const x = a < b;',
      '```',
      '',
      '---'
    ].join('\n');

    const blocks = parseMarkdownToBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading_1',
      'paragraph',
      'heading_2',
      'bullet_list',
      'numbered_list',
      'checklist',
      'checklist',
      'quote',
      'callout',
      'code_block',
      'divider'
    ]);

    expect(blocks[0]).toMatchObject({ type: 'heading_1', content: 'Architecture Overview', properties: { level: 1 } });
    expect(blocks[5]).toMatchObject({ type: 'checklist', content: 'Completed item', properties: { checked: true } });
    expect(blocks[8]).toMatchObject({
      type: 'callout',
      content: 'Watch out for version conflicts',
      properties: { calloutType: 'warning' }
    });
    expect(blocks[9]).toMatchObject({
      type: 'code_block',
      content: 'const x = a < b;',
      properties: { language: 'ts' }
    });
  });

  it('strips executable HTML, script tags, event handlers, and javascript: URIs without corrupting code comparisons', () => {
    const dirty = [
      '<script>alert(1)</script>',
      '<scr<script>ipt>alert(2)</scr</script>ipt>',
      '<img src="x" onerror="fetch(\'//evil\')" />',
      '[click](javascript:alert(1))',
      '[weird](j\na\tv\na\rscript:alert(1))',
      '[data](data:text/html,<script>evil()</script>)',
      'if (count < 10 && total > 0)'
    ].join(' ');

    const cleaned = sanitizeImportedText(dirty);
    expect(cleaned.toLowerCase()).not.toContain('<script');
    expect(cleaned.toLowerCase()).not.toContain('onerror=');
    expect(cleaned.toLowerCase()).not.toContain('javascript:');
    expect(cleaned.toLowerCase()).not.toContain('data:text/html');
    expect(cleaned).toContain('if (count < 10 && total > 0)');
  });

  it('rejects prototype pollution keys and excessive object nesting depth', () => {
    expect(() => safeJsonParse('{"__proto__": {"polluted": true}}')).toThrow(
      /Disallowed property key/i
    );
    expect(() => safeJsonParse('{"nested": {"constructor": {"x": 1}}}')).toThrow(
      /Disallowed property key/i
    );

    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 40; i += 1) {
      deep = { child: deep };
    }
    expect(() => assertSafeObjectStructure(deep)).toThrow(/nesting depth/i);
  });

  it('parses ChatGPT, Claude, and Gemini exports into callouts and assistant Markdown blocks', () => {
    const chatGptExport = {
      title: 'Session',
      mapping: {
        n1: {
          message: {
            author: { role: 'user' },
            create_time: 100,
            content: { parts: ['Explain optimistic locking <script>bad()</script>'] }
          }
        },
        n2: {
          message: {
            author: { role: 'assistant' },
            create_time: 200,
            content: { parts: ['## Answer\n\nCheck expectedVersion.'] }
          }
        }
      }
    };
    const cg = parseAiChatToBlocks(chatGptExport);
    expect(cg.sourceType).toBe('chatgpt');
    expect(cg.blocks).toHaveLength(3);
    expect(cg.blocks[0]).toMatchObject({
      type: 'callout',
      content: 'Explain optimistic locking',
      properties: { calloutType: 'info' }
    });
    expect(cg.blocks[1].type).toBe('heading_2');

    const claudeExport = {
      chat_messages: [
        { sender: 'human', text: 'Summarize REST' },
        { sender: 'assistant', text: '- Stateless\n- JSON envelopes' }
      ]
    };
    const claude = parseAiChatToBlocks(claudeExport);
    expect(claude.sourceType).toBe('claude');
    expect(claude.blocks.map((b) => b.type)).toEqual(['callout', 'bullet_list', 'bullet_list']);

    const geminiExport = {
      contents: [
        { role: 'user', parts: [{ text: 'Write TS snippet' }] },
        { role: 'model', parts: [{ text: '```ts\nexport const ok = true;\n```' }] }
      ]
    };
    const gemini = parseAiChatToBlocks(geminiExport);
    expect(gemini.sourceType).toBe('gemini');
    expect(gemini.blocks.map((b) => b.type)).toEqual(['callout', 'code_block']);
  });
});

it('round trips extended blocks via readable Markdown with structured metadata',()=>{
 const types:Block['type'][]=['toggle','table','image','file','bookmark','embed','equation','columns','page_link','toc','database_view'];
 const drafts=types.map(type=>({type,content:'Example',properties:{grid:[['Name'],['Ada']],children:['a']}}));
 const md=serializeBlocksToMarkdown(drafts as unknown as Block[]);
 expect(md).toContain('| Ada |');
 expect(parseMarkdownToBlocks(md)).toEqual(drafts);
 expect(parseMarkdownToBlocks('| Heading |\n| --- |\n| First |')[0].properties.grid).toEqual([['Heading'],['First']]);
});

describe('Real export shapes', () => {
  const node = (id: string, parent: string | null, role: string, text: string, extra: object = {}) => ({
    id, parent, children: [],
    message: { id, author: { role }, create_time: 1, content: { content_type: 'text', parts: [text] }, metadata: extra }
  });

  it('follows the visible ChatGPT branch and skips hidden system messages', () => {
    const export_ = [{
      title: 'Caching', current_node: 'a2',
      mapping: {
        root: { id: 'root', parent: null, children: ['sys'], message: null },
        sys: node('sys', 'root', 'system', 'hidden prompt', { is_visually_hidden_from_conversation: true }),
        q: node('q', 'sys', 'user', 'What is a CDN?'),
        a1: node('a1', 'q', 'assistant', 'Discarded first reply'),
        a2: node('a2', 'q', 'assistant', 'Kept regenerated reply')
      }
    }];
    const parsed = parseAiChatTurns(export_);
    expect(parsed.turns.map(turn => turn.text)).toEqual(['What is a CDN?', 'Kept regenerated reply']);
    expect(parsed.conversations).toEqual([{ title: 'Caching', start: 0, count: 2 }]);
  });

  it('labels each conversation of a multi-conversation export and honours the selection', () => {
    const raw = [
      { name: 'First chat', chat_messages: [{ sender: 'human', text: 'one' }, { sender: 'assistant', text: 'two' }] },
      { name: 'Second chat', chat_messages: [{ sender: 'human', text: 'three' }, { sender: 'assistant', text: 'four' }] }
    ];
    const parsed = parseAiChatTurns(raw);
    expect(parsed.conversations).toEqual([
      { title: 'First chat', start: 0, count: 2 }, { title: 'Second chat', start: 2, count: 2 }
    ]);
    const { blocks } = parseAiChatToBlocks(raw, undefined, [2, 3]);
    expect(blocks.map(block => [block.type, block.content])).toEqual([
      ['heading_2', 'Second chat'], ['callout', 'three'], ['paragraph', 'four']
    ]);
  });
});
