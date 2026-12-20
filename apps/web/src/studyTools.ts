import type { Block } from '@conote/contracts';

export type StudyCard = { question: string; answer: string };
export type QuizQuestion = { question: string; options: string[]; correct: number };

const isHeading = (block: Block) => block.type.startsWith('heading_');
const DEFINITION = /^([^:\n]{2,80}):\s+(\S[\s\S]{3,})$/;

/**
 * Cards come from three page structures: a heading and the content under it, a
 * toggle and its details, and "Term: definition" lines. A definition always
 * makes its own card, so it is left out of its heading's answer.
 */
export function buildFlashcards(blocks: Block[]): StudyCard[] {
  const cards: StudyCard[] = [];
  const seen = new Set<string>();
  const add = (question: string, answer: string) => {
    const card = { question: question.trim(), answer: answer.trim() };
    if (!card.question || !card.answer || seen.has(card.question.toLowerCase())) return;
    seen.add(card.question.toLowerCase());
    cards.push(card);
  };
  const definitionOf = (block: Block) => block.type !== 'code_block' && DEFINITION.exec(block.content);
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (isHeading(block)) {
      const answer: string[] = [];
      for (let next = index + 1; next < blocks.length && !isHeading(blocks[next]) && blocks[next].type !== 'divider'; next++) {
        if (blocks[next].content.trim() && !definitionOf(blocks[next])) answer.push(blocks[next].content.trim());
        if (answer.length === 4) break;
      }
      add(block.content, answer.join('\n'));
      continue;
    }
    if (block.type === 'toggle') {
      add(block.content, (block.properties?.children ?? []).join('\n'));
      continue;
    }
    const definition = definitionOf(block);
    if (definition) add(definition[1], definition[2]);
  }
  return cards;
}

/** Deterministic shuffle so a quiz does not reorder itself between renders. */
function rank(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return hash >>> 0;
}

/** Multiple choice from the cards themselves; other answers act as distractors. */
export function buildQuiz(cards: StudyCard[]): QuizQuestion[] {
  const answers = [...new Set(cards.map(card => card.answer))];
  if (answers.length < 2) return [];
  return cards.map(card => {
    const order = (answer: string) => rank(`${card.question}\n${answer}`);
    const wrong = answers.filter(answer => answer !== card.answer).sort((a, b) => order(a) - order(b)).slice(0, 3);
    const options = [...wrong, card.answer].sort((a, b) => order(a) - order(b));
    return { question: card.question, options, correct: options.indexOf(card.answer) };
  });
}
