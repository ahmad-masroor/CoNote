import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { Notification, NotificationType } from '@conote/contracts';

export type NotificationDto = Notification;

export interface NotificationDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: NotificationType;
  actorId: Types.ObjectId;
  pageId: Types.ObjectId | null;
  workspaceId: Types.ObjectId | null;
  blockId: string | null;
  commentId: string | null;
  message: string;
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<NotificationDocument>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    type: {
      type: String,
      enum: ['mention', 'comment', 'invite', 'permission_change'],
      required: true
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    pageId: {
      type: Schema.Types.ObjectId,
      ref: 'Page',
      default: null
    },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      default: null
    },
    blockId: {
      type: String,
      default: null
    },
    commentId: {
      type: String,
      default: null
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500
    },
    isRead: {
      type: Boolean,
      default: false
    }
  },
  {
    collection: 'notifications',
    timestamps: true
  }
);

notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

export const NotificationModel =
  (mongoose.models.Notification as mongoose.Model<NotificationDocument> | undefined) ??
  mongoose.model<NotificationDocument>('Notification', notificationSchema);

export interface NotificationLean {
  _id: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  type: NotificationType;
  actorId: Types.ObjectId | string;
  pageId?: Types.ObjectId | string | null;
  workspaceId?: Types.ObjectId | string | null;
  blockId?: string | null;
  commentId?: string | null;
  message: string;
  isRead: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

export function toNotificationDto(doc: NotificationLean): NotificationDto {
  return {
    id: String(doc._id),
    userId: String(doc.userId),
    type: doc.type,
    actorId: String(doc.actorId),
    pageId: doc.pageId ? String(doc.pageId) : null,
    workspaceId: doc.workspaceId ? String(doc.workspaceId) : null,
    blockId: doc.blockId ?? null,
    commentId: doc.commentId ?? null,
    message: doc.message,
    isRead: doc.isRead,
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt)
  };
}
