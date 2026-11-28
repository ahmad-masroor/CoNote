import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { UserSummary } from '@conote/contracts';

export interface CommentDto {
  id: string;
  blockId: string;
  pageId: string;
  workspaceId: string;
  authorId: string;
  author?: UserSummary;
  content: string;
  isResolved: boolean;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CommentDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  blockId: string;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  authorId: Types.ObjectId;
  content: string;
  isResolved: boolean;
  resolvedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const commentSchema = new Schema<CommentDocument>(
  {
    blockId: {
      type: String,
      required: true
    },
    pageId: {
      type: Schema.Types.ObjectId,
      ref: 'Page',
      required: true
    },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true
    },
    authorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000
    },
    isResolved: {
      type: Boolean,
      default: false
    },
    resolvedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    collection: 'comments',
    timestamps: true
  }
);

commentSchema.index({ blockId: 1, createdAt: 1 });
commentSchema.index({ pageId: 1, isResolved: 1 });
commentSchema.index({ workspaceId: 1, blockId: 1 });

export const CommentModel =
  (mongoose.models.Comment as mongoose.Model<CommentDocument> | undefined) ??
  mongoose.model<CommentDocument>('Comment', commentSchema);

export interface CommentLean {
  _id: Types.ObjectId | string;
  blockId: string;
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  authorId: Types.ObjectId | string;
  content: string;
  isResolved: boolean;
  resolvedBy?: Types.ObjectId | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

export function toCommentDto(doc: CommentLean, author?: UserSummary): CommentDto {
  return {
    id: String(doc._id),
    blockId: doc.blockId,
    pageId: String(doc.pageId),
    workspaceId: String(doc.workspaceId),
    authorId: String(doc.authorId),
    ...(author ? { author } : {}),
    content: doc.content,
    isResolved: doc.isResolved,
    resolvedBy: doc.resolvedBy ? String(doc.resolvedBy) : null,
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt)
  };
}
