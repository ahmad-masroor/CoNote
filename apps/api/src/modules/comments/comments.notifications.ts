export const MAX_NOTIFICATION_FANOUT = 50;

export type CommentNotificationType = 'mention' | 'comment';

export interface PlannedCommentNotification {
  userId: string;
  type: CommentNotificationType;
}

export function planCommentNotifications(input: {
  actorId: string;
  mentionIds: readonly string[];
  commentRecipientIds: readonly string[];
  maxFanout?: number;
}): PlannedCommentNotification[] {
  const cap = Math.max(0, input.maxFanout ?? MAX_NOTIFICATION_FANOUT);
  const notified = new Set<string>();
  const plan: PlannedCommentNotification[] = [];

  function add(userId: string, type: CommentNotificationType): void {
    if (!userId || userId === input.actorId || notified.has(userId) || plan.length >= cap) return;
    notified.add(userId);
    plan.push({ userId, type });
  }

  for (const userId of input.mentionIds) add(userId, 'mention');
  for (const userId of input.commentRecipientIds) add(userId, 'comment');
  return plan;
}
