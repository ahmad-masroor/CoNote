import type { Block } from '@conote/contracts';

export type StudyCard = { question: string; answer: string };

export function buildFlashcards(blocks: Block[]): StudyCard[] {
  const cards: StudyCard[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const heading = blocks[index];
    if (!['heading_1', 'heading_2', 'heading_3'].includes(heading.type) || !heading.content.trim()) continue;
    const answer = blocks[index + 1];
    if (answer?.content.trim() && !answer.type.startsWith('heading'))
      cards.push({ question: heading.content.trim(), answer: answer.content.trim() });
  }
  return cards;
}
