import mongoose, { Schema, type Types } from 'mongoose';
import type { BoardLayout } from '@conote/contracts';

export interface BoardLayoutLean {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  sections: BoardLayout['sections'];
  updatedAt: Date;
}

const boardLayoutSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    sections: { type: [Schema.Types.Mixed], default: [] }
  },
  { collection: 'board_layouts', timestamps: { createdAt: false, updatedAt: true }, minimize: false }
);

boardLayoutSchema.index({ userId: 1, workspaceId: 1 }, { unique: true });

export const BoardLayoutModel =
  (mongoose.models.BoardLayout as mongoose.Model<BoardLayoutLean> | undefined) ??
  mongoose.model<BoardLayoutLean>('BoardLayout', boardLayoutSchema);
