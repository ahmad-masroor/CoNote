import { describe, expect, it } from 'vitest';
import { MAX_NOTIFICATION_FANOUT, planCommentNotifications } from './comments.notifications.js';

describe('planCommentNotifications', () => {
  it('dedupes recipients per event, never notifies the actor, and keeps mentions ahead of replies', () => {
    const plan = planCommentNotifications({
      actorId: 'actor',
      mentionIds: ['m1', 'actor', 'm1', 'm2'],
      commentRecipientIds: ['m2', 'author', 'm1', 'author', 'actor']
    });
    expect(plan).toEqual([
      { userId: 'm1', type: 'mention' },
      { userId: 'm2', type: 'mention' },
      { userId: 'author', type: 'comment' }
    ]);
  });

  it('caps fan-out and prioritizes mentions before thread participants', () => {
    const plan = planCommentNotifications({
      actorId: 'actor',
      mentionIds: ['m1', 'm2'],
      commentRecipientIds: ['c1', 'c2', 'c3'],
      maxFanout: 3
    });
    expect(plan).toEqual([
      { userId: 'm1', type: 'mention' },
      { userId: 'm2', type: 'mention' },
      { userId: 'c1', type: 'comment' }
    ]);
  });

  it('bounds the default fan-out to the documented maximum', () => {
    const many = Array.from({ length: MAX_NOTIFICATION_FANOUT + 10 }, (_, index) => `u${index}`);
    const plan = planCommentNotifications({
      actorId: 'actor',
      mentionIds: [],
      commentRecipientIds: many
    });
    expect(plan).toHaveLength(MAX_NOTIFICATION_FANOUT);
  });
});
