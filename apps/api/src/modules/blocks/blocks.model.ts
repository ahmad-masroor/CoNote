import { randomUUID } from 'node:crypto';
import mongoose, { Schema, type Document, type Types } from 'mongoose';
import {
  BlockTypeEnum,
  type Block,
  type BlockProperties,
  type BlockType
} from '@conote/contracts';

export interface BlockDocument extends Document<string> {
  _id: string;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  type: BlockType;
  content: string;
  properties: BlockProperties;
  orderKey: string;
  version: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const blockSchema = new Schema<BlockDocument>(
  {
    _id: {
      type: String,
      default: () => randomUUID()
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
    type: {
      type: String,
      enum: BlockTypeEnum.options,
      required: true
    },
    content: {
      type: String,
      default: '',
      maxlength: 50000
    },
    properties: {
      type: Schema.Types.Mixed,
      default: () => ({})
    },
    orderKey: {
      type: String,
      required: true,
      maxlength: 256
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: 0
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
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    collection: 'blocks',
    timestamps: true,
    minimize: false
  }
);

blockSchema.index({ pageId: 1, isDeleted: 1, orderKey: 1 });
blockSchema.index({ pageId: 1, orderKey: 1 });
blockSchema.index({ pageId: 1, _id: 1 });
blockSchema.index({ workspaceId: 1, pageId: 1 });
blockSchema.index({ workspaceId: 1, updatedAt: -1 });
blockSchema.index({ pageId: 1, updatedAt: -1 });
blockSchema.index({ workspaceId: 1, 'properties.pageRef': 1 }, {
  partialFilterExpression: { 'properties.pageRef': { $exists: true } }
});
blockSchema.index({ workspaceId: 1, 'properties.inlineMarks.pageRef': 1 }, {
  partialFilterExpression: { 'properties.inlineMarks.pageRef': { $exists: true } }
});

export const BlockModel =
  (mongoose.models.Block as mongoose.Model<BlockDocument> | undefined) ??
  mongoose.model<BlockDocument>('Block', blockSchema);

export interface BlockLean {
  _id: string;
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  type: BlockType;
  content: string;
  properties?: BlockProperties;
  orderKey: string;
  version: number;
  isDeleted: boolean;
  deletedAt?: Date | string | null;
  createdBy: Types.ObjectId | string;
  updatedBy: Types.ObjectId | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toBlockDto(block: BlockLean): Block {
  return {
    id: String(block._id),
    pageId: String(block.pageId),
    workspaceId: String(block.workspaceId),
    type: block.type,
    content: block.content ?? '',
    properties: block.properties ?? {},
    orderKey: block.orderKey,
    version: block.version,
    createdBy: String(block.createdBy),
    updatedBy: String(block.updatedBy),
    createdAt: block.createdAt instanceof Date ? block.createdAt.toISOString() : block.createdAt,
    updatedAt: block.updatedAt instanceof Date ? block.updatedAt.toISOString() : block.updatedAt
  };
}
