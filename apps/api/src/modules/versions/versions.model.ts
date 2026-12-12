import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { Block, VersionSnapshotDetail, VersionSnapshotSummary } from '@conote/contracts';

export type VersionSnapshotSummaryDto = VersionSnapshotSummary;
export type VersionSnapshotDetailDto = VersionSnapshotDetail;

export interface VersionSnapshotDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  versionNumber: number;
  title: string | null;
  blocksData: Block[];
  isAutomatic: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
}

const versionSnapshotSchema = new Schema<VersionSnapshotDocument>(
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
    versionNumber: {
      type: Number,
      required: true,
      min: 1
    },
    title: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null
    },
    blocksData: {
      type: Schema.Types.Mixed,
      required: true,
      default: () => []
    },
    isAutomatic: {
      type: Boolean,
      default: false
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    collection: 'version_snapshots',
    timestamps: { createdAt: true, updatedAt: false },
    minimize: false
  }
);

versionSnapshotSchema.index({ pageId: 1, versionNumber: -1 }, { unique: true });
versionSnapshotSchema.index({ pageId: 1, isAutomatic: 1, createdAt: -1 });

export const VersionSnapshotModel =
  (mongoose.models.VersionSnapshot as mongoose.Model<VersionSnapshotDocument> | undefined) ??
  mongoose.model<VersionSnapshotDocument>('VersionSnapshot', versionSnapshotSchema);

export interface VersionSnapshotLean {
  _id: Types.ObjectId | string;
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  versionNumber: number;
  title?: string | null;
  blocksData: Block[];
  isAutomatic?: boolean;
  createdBy: Types.ObjectId | string;
  createdAt: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

export function toVersionSummaryDto(doc: VersionSnapshotLean): VersionSnapshotSummaryDto {
  return {
    id: String(doc._id),
    pageId: String(doc.pageId),
    workspaceId: String(doc.workspaceId),
    versionNumber: doc.versionNumber,
    title: doc.title ?? null,
    blockCount: Array.isArray(doc.blocksData) ? doc.blocksData.length : 0,
    isAutomatic: Boolean(doc.isAutomatic),
    createdBy: String(doc.createdBy),
    createdAt: toIso(doc.createdAt)
  };
}

export function toVersionDetailDto(doc: VersionSnapshotLean): VersionSnapshotDetailDto {
  return {
    ...toVersionSummaryDto(doc),
    blocksData: Array.isArray(doc.blocksData) ? doc.blocksData : []
  };
}
