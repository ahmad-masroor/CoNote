import mongoose, { Schema, type Types } from 'mongoose';
import type { PageTemplateRecord } from '@conote/contracts';

export interface PageTemplateLean {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  name: string;
  description: string;
  blocks: PageTemplateRecord['blocks'];
  createdBy: Types.ObjectId;
  createdAt: Date;
}

const templateSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 200 },
    blocks: { type: [Schema.Types.Mixed], required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { collection: 'page_templates', timestamps: { createdAt: true, updatedAt: false }, minimize: false }
);

templateSchema.index({ workspaceId: 1, createdAt: -1 });

export const PageTemplateModel: mongoose.Model<any> =
  mongoose.models.PageTemplate ?? mongoose.model('PageTemplate', templateSchema);

export function toTemplateDto(doc: PageTemplateLean): PageTemplateRecord {
  return {
    id: String(doc._id),
    workspaceId: String(doc.workspaceId),
    name: doc.name,
    description: doc.description ?? '',
    blocks: doc.blocks,
    createdBy: String(doc.createdBy),
    createdAt: doc.createdAt.toISOString()
  };
}
