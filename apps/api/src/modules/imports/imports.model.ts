import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { ImportRecord, ImportSourceType } from '@conote/contracts';

export type ImportRecordDto = ImportRecord;

export interface ImportRecordDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  sourceType: ImportSourceType;
  originalFileName: string;
  blocksCreated: number;
  importedBy: Types.ObjectId;
  turns?: { role: 'user' | 'assistant'; text: string }[];
  turnCount: number;
  transcriptTruncated: boolean;
  createdAt: Date;
}

const importRecordSchema = new Schema<ImportRecordDocument>(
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
    sourceType: {
      type: String,
      enum: ['chatgpt', 'claude', 'gemini', 'markdown'],
      required: true
    },
    originalFileName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    blocksCreated: {
      type: Number,
      required: true,
      min: 0
    },
    importedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    turns: {
      type: [{ _id: false, role: { type: String, enum: ['user', 'assistant'] }, text: String }],
      select: false
    },
    turnCount: { type: Number, default: 0 },
    transcriptTruncated: { type: Boolean, default: false }
  },
  {
    collection: 'import_records',
    timestamps: { createdAt: true, updatedAt: false }
  }
);

importRecordSchema.index({ pageId: 1, createdAt: -1 });
importRecordSchema.index({ workspaceId: 1, pageId: 1 });

export const ImportRecordModel =
  (mongoose.models.ImportRecord as mongoose.Model<ImportRecordDocument> | undefined) ??
  mongoose.model<ImportRecordDocument>('ImportRecord', importRecordSchema);

export interface ImportRecordLean {
  _id: Types.ObjectId | string;
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  sourceType: ImportSourceType;
  originalFileName: string;
  blocksCreated: number;
  importedBy: Types.ObjectId | string;
  turnCount?: number;
  createdAt: Date | string;
}

export function toImportRecordDto(doc: ImportRecordLean): ImportRecordDto {
  return {
    id: String(doc._id),
    pageId: String(doc.pageId),
    workspaceId: String(doc.workspaceId),
    sourceType: doc.sourceType,
    originalFileName: doc.originalFileName,
    blocksCreated: doc.blocksCreated,
    importedBy: String(doc.importedBy),
    turnCount: doc.turnCount ?? 0,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt
  };
}
