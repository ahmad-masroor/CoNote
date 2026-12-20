import type {
  ListNotificationsQuery,
  Notification,
  NotificationType,
  PaginationMeta
} from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { UserModel } from '../users/users.model.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import {
  NotificationModel,
  toNotificationDto,
  type NotificationLean
} from './notifications.model.js';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  actorId: string;
  pageId?: string | null;
  workspaceId?: string | null;
  blockId?: string | null;
  commentId?: string | null;
  message: string;
}

function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages
  };
}

export async function createNotification(
  input: CreateNotificationInput
): Promise<Notification | null> {
  if (input.userId === input.actorId) {
    return null;
  }
  if (await UserModel.exists({ _id: input.userId, mutedNotificationTypes: input.type })) {
    return null;
  }

  const created = await NotificationModel.create({
    userId: input.userId,
    type: input.type,
    actorId: input.actorId,
    pageId: input.pageId ?? null,
    workspaceId: input.workspaceId ?? null,
    blockId: input.blockId ?? null,
    commentId: input.commentId ?? null,
    message: input.message.trim().slice(0, 500),
    isRead: false
  });

  const dto = toNotificationDto(created.toObject() as NotificationLean);
  getRealtimeBroadcaster().emitToUser(input.userId, 'server:notification', { notification: dto });
  return dto;
}

export async function listUserNotifications(
  userId: string,
  query: ListNotificationsQuery
): Promise<{ items: Notification[]; meta: PaginationMeta & { unreadCount: number } }> {
  const filter: Record<string, unknown> = { userId };
  if (query.unreadOnly) {
    filter.isRead = false;
  }

  const skip = (query.page - 1) * query.limit;
  const [total, unreadCount, docs] = await Promise.all([
    NotificationModel.countDocuments(filter).exec(),
    NotificationModel.countDocuments({ userId, isRead: false }).exec(),
    NotificationModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean<NotificationLean[]>()
      .exec()
  ]);

  return {
    items: docs.map(toNotificationDto),
    meta: {
      ...buildPaginationMeta(query.page, query.limit, total),
      unreadCount
    }
  };
}

export async function markNotificationRead(
  notificationId: string,
  userId: string
): Promise<Notification> {
  const updated = await NotificationModel.findOneAndUpdate(
    { _id: notificationId, userId },
    { $set: { isRead: true } },
    { returnDocument: 'after' }
  )
    .lean<NotificationLean>()
    .exec();

  if (!updated) {
    throw new AppError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
  }

  return toNotificationDto(updated);
}

export async function markAllNotificationsRead(userId: string): Promise<{ markedReadCount: number }> {
  const result = await NotificationModel.updateMany(
    { userId, isRead: false },
    { $set: { isRead: true } }
  ).exec();

  return {
    markedReadCount: result.modifiedCount ?? 0
  };
}
