import { describe, expect, it } from 'vitest';
import { extractTakeaways, formatTakeaways } from './takeaways';

describe('extractive page takeaways', () => {
  it('selects a bounded set of content sentences in source order', () => {
    const result = extractTakeaways('Today we met the design team. The new project schedule protects focus time. Database views help teams organize project schedules. We agreed to review the schedule next week.', 2);
    expect(result).toHaveLength(2);
    expect(result[0]).toContain('project schedule');
    expect(result[1]).toContain('Database views');
  });

  it('handles Markdown labels and skips short fragments', () => {
    expect(extractTakeaways('# Notes\nHi.\n- The rollout plan includes a staged customer migration.')).toEqual([
      'The rollout plan includes a staged customer migration.'
    ]);
  });

  it('formats generated notes as a callout body', () => {
    expect(formatTakeaways(['First takeaway.', 'Second takeaway.'])).toBe('Key takeaways\n• First takeaway.\n• Second takeaway.');
  });
});
