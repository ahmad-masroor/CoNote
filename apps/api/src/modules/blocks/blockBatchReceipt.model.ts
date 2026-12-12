import type { PageBlockBatchResult } from '@conote/contracts';
import mongoose, { Schema, type Types } from 'mongoose';

interface BlockBatchReceipt {
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  actorId: Types.ObjectId;
  batchId: string;
  payloadHash: string;
  changes: PageBlockBatchResult['changes'];
}

const blockBatchReceiptSchema = new Schema<BlockBatchReceipt>(
  {
    pageId: { type: Schema.Types.ObjectId, required: true },
    workspaceId: { type: Schema.Types.ObjectId, required: true },
    actorId: { type: Schema.Types.ObjectId, required: true },
    batchId: { type: String, required: true },
    payloadHash: { type: String, required: true },
    changes: [{
      _id: false,
      id: { type: String, required: true },
      version: { type: Number, required: true },
      deleted: { type: Boolean, required: true }
    }]
  },
  { collection: 'block_batch_receipts' }
);

blockBatchReceiptSchema.index({ pageId: 1, actorId: 1, batchId: 1 }, { unique: true });

export const BlockBatchReceiptModel =
  (mongoose.models.BlockBatchReceipt as mongoose.Model<BlockBatchReceipt> | undefined) ??
  mongoose.model<BlockBatchReceipt>('BlockBatchReceipt', blockBatchReceiptSchema);
