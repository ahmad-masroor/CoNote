import mongoose, { Schema, type Document, type Types } from 'mongoose';

export type SharePermission = 'view' | 'comment' | 'edit';

export interface ShareLinkDto {
  id: string;
  pageId: string;
  workspaceId: string;
  token: string;
  permission: SharePermission;
  isPublic: boolean;
  expiresAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShareLinkDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  token: string;
  permission: SharePermission;
  isPublic: boolean;
  expiresAt: Date | null;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const shareLinkSchema = new Schema<ShareLinkDocument>(
  {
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
    token: {
      type: String,
      required: true,
      unique: true
    },
    permission: {
      type: String,
      enum: ['view', 'comment', 'edit'],
      required: true,
      default: 'view'
    },
    isPublic: {
      type: Boolean,
      default: true
    },
    expiresAt: {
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
    collection: 'shares',
    timestamps: true
  }
);

shareLinkSchema.index({ pageId: 1, createdAt: -1 });
shareLinkSchema.index({ workspaceId: 1, pageId: 1 });

export const ShareLinkModel =
  (mongoose.models.ShareLink as mongoose.Model<ShareLinkDocument> | undefined) ??
  mongoose.model<ShareLinkDocument>('ShareLink', shareLinkSchema);

export interface ShareLinkLean {
  _id: Types.ObjectId | string;
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  token: string;
  permission: SharePermission;
  isPublic: boolean;
  expiresAt?: Date | string | null;
  createdBy: Types.ObjectId | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

export function toShareLinkDto(doc: ShareLinkLean): ShareLinkDto {
  return {
    id: String(doc._id),
    pageId: String(doc.pageId),
    workspaceId: String(doc.workspaceId),
    token: doc.token,
    permission: doc.permission,
    isPublic: doc.isPublic,
    expiresAt: doc.expiresAt ? toIso(doc.expiresAt) : null,
    createdBy: String(doc.createdBy),
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt)
  };
}
