import { describe, expect, it } from 'vitest';
import type { Block } from '@conote/contracts';
import { buildFlashcards, buildQuiz } from './studyTools';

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

describe('richer cards and quizzes', () => {
  it('collects all content under a heading, toggles and definition lines', () => {
    const toggle = { ...block('toggle', 'Why cache?'), properties: { children: ['Speed'] } };
    expect(buildFlashcards([
      block('paragraph', 'Latency: time to the first byte'),
      toggle,
      block('heading_2', 'CDN'), block('bullet_list', 'Edge servers'), block('bullet_list', 'Cached copies')
    ])).toEqual([
      { question: 'Latency', answer: 'time to the first byte' },
      { question: 'Why cache?', answer: 'Speed' },
      { question: 'CDN', answer: 'Edge servers\nCached copies' }
    ]);
  });

  it('makes a card for each definition under a page title', () => {
    expect(buildFlashcards([
      block('heading_1', 'Networks'), block('paragraph', 'Latency: time to first byte'), block('paragraph', 'Bandwidth: data per second')
    ]).map(card => card.question)).toEqual(['Latency', 'Bandwidth']);
  });

  it('builds stable multiple choice questions with exactly one correct option', () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map(id => ({ question: id, answer: `answer ${id}` }));
    const quiz = buildQuiz(cards);
    expect(quiz).toEqual(buildQuiz(cards));
    quiz.forEach((item, index) => {
      expect(item.options).toHaveLength(4);
      expect(new Set(item.options).size).toBe(4);
      expect(item.options[item.correct]).toBe(cards[index].answer);
    });
    expect(buildQuiz(cards.slice(0, 1))).toEqual([]);
  });
});
