import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { ChatIntegrationRecord } from '@conote/contracts';

export type ChatIntegrationRecordDto = ChatIntegrationRecord;

export interface ChatIntegrationRecordDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  source: string;
  externalChatId: string;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  blocksCreated: number;
  payloadHash: string;
  capturedAt: Date;
  processedMessageIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

const chatImportRecordSchema = new Schema<ChatIntegrationRecordDocument>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    source: {
      type: String,
      required: true
    },
    externalChatId: {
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
    blocksCreated: {
      type: Number,
      required: true,
      min: 0
    },
    payloadHash: {
      type: String,
      required: true
    },
    capturedAt: {
      type: Date,
      required: true
    },
    processedMessageIds: {
      type: [String],
      required: true,
      default: []
    }
  },
  {
    collection: 'chat_import_records',
    timestamps: { createdAt: true, updatedAt: true }
  }
);

chatImportRecordSchema.index(
  { userId: 1, source: 1, externalChatId: 1 },
  { unique: true }
);
chatImportRecordSchema.index({ pageId: 1 });
chatImportRecordSchema.index({ workspaceId: 1 });

export const ChatImportRecordModel =
  (mongoose.models.ChatImportRecord as mongoose.Model<ChatIntegrationRecordDocument> | undefined) ??
  mongoose.model<ChatIntegrationRecordDocument>('ChatImportRecord', chatImportRecordSchema);

export interface ChatIntegrationRecordLean {
  _id: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  source: string;
  externalChatId: string;
  pageId: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  blocksCreated: number;
  payloadHash: string;
  capturedAt: Date | string;
  processedMessageIds: string[];
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toChatIntegrationRecordDto(doc: ChatIntegrationRecordLean): ChatIntegrationRecord {
  return {
    id: String(doc._id),
    userId: String(doc.userId),
    source: doc.source,
    externalChatId: doc.externalChatId,
    pageId: String(doc.pageId),
    workspaceId: String(doc.workspaceId),
    blocksCreated: doc.blocksCreated,
    payloadHash: doc.payloadHash,
    capturedAt: doc.capturedAt instanceof Date ? doc.capturedAt.toISOString() : doc.capturedAt,
    processedMessageIds: doc.processedMessageIds
  };
}
