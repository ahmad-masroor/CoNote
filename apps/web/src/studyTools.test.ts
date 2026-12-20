import { describe, expect, it } from 'vitest';
import type { Block } from '@conote/contracts';
import { buildFlashcards } from './studyTools';

const block = (type: Block['type'], content: string): Block => ({
  id: content || type, pageId: 'page', workspaceId: 'workspace', orderKey: content || type,
  type, content, properties: {}, version: 1, createdBy: 'user', updatedBy: 'user',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
});

describe('local study cards', () => {
  it('pairs each heading with the next non-heading block', () => {
    expect(buildFlashcards([
      block('heading_2', '  HTTP  '), block('paragraph', 'A request/response protocol.'),
      block('heading_2', 'WebSocket'),
      block('code_block', 'A persistent connection.')
    ])).toEqual([
      { question: 'HTTP', answer: 'A request/response protocol.' },
      { question: 'WebSocket', answer: 'A persistent connection.' }
    ]);
  });

  it('ignores empty headings and returns no cards without an answer block', () => {
    expect(buildFlashcards([block('heading_2', ' '), block('heading_1', 'Unanswered')])).toEqual([]);
  });
});
