import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { Page } from '@conote/contracts';

export interface PageDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  parentPageId: Types.ObjectId | null;
  title: string;
  icon: string | null;
  coverUrl: string | null;
  orderIndex: number;
  blockEditRevision: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const pageSchema = new Schema<PageDocument>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true
    },
    parentPageId: {
      type: Schema.Types.ObjectId,
      ref: 'Page',
      default: null
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
      default: 'Untitled'
    },
    icon: {
      type: String,
      default: null
    },
    coverUrl: {
      type: String,
      default: null
    },
    orderIndex: {
      type: Number,
      default: 0,
      min: 0
    },
    blockEditRevision: {
      type: Number,
      default: 0
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    deletedAt: {
      type: Date,
      default: null
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    collection: 'pages',
    timestamps: true
  }
);

pageSchema.index({ workspaceId: 1, parentPageId: 1, orderIndex: 1 });
pageSchema.index({ workspaceId: 1, isDeleted: 1 });

export const PageModel =
  (mongoose.models.Page as mongoose.Model<PageDocument> | undefined) ??
  mongoose.model<PageDocument>('Page', pageSchema);

export interface PageLean {
  _id: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  parentPageId: Types.ObjectId | string | null;
  title: string;
  icon?: string | null;
  coverUrl?: string | null;
  orderIndex: number;
  isDeleted: boolean;
  deletedAt?: Date | string | null;
  createdBy: Types.ObjectId | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function toPageDto(page: PageLean): Page {
  return {
    id: String(page._id),
    workspaceId: String(page.workspaceId),
    parentPageId: page.parentPageId ? String(page.parentPageId) : null,
    title: page.title,
    icon: page.icon ?? null,
    coverUrl: page.coverUrl ?? null,
    orderIndex: page.orderIndex,
    isDeleted: page.isDeleted,
    deletedAt: toIsoOrNull(page.deletedAt),
    createdBy: String(page.createdBy),
    createdAt: page.createdAt instanceof Date ? page.createdAt.toISOString() : page.createdAt,
    updatedAt: page.updatedAt instanceof Date ? page.updatedAt.toISOString() : page.updatedAt
  };
}
