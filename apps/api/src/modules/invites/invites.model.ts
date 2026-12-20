import mongoose, { Schema, type Types } from 'mongoose';
import type { InviteRole, WorkspaceInvite } from '@conote/contracts';

export interface WorkspaceInviteLean {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  email: string;
  role: InviteRole;
  tokenHash: string;
  invitedBy: Types.ObjectId;
  expiresAt: Date;
  createdAt: Date;
}

const inviteSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ['admin', 'member', 'guest'], required: true },
    tokenHash: { type: String, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true }
  },
  { collection: 'workspace_invites', timestamps: true }
);

inviteSchema.index({ workspaceId: 1, email: 1 }, { unique: true });
inviteSchema.index({ tokenHash: 1 }, { unique: true });
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const WorkspaceInviteModel: mongoose.Model<any> =
  mongoose.models.WorkspaceInvite ?? mongoose.model('WorkspaceInvite', inviteSchema);

export function toInviteDto(doc: WorkspaceInviteLean): WorkspaceInvite {
  return {
    id: String(doc._id),
    workspaceId: String(doc.workspaceId),
    email: doc.email,
    role: doc.role,
    invitedBy: String(doc.invitedBy),
    expiresAt: doc.expiresAt.toISOString(),
    createdAt: doc.createdAt.toISOString()
  };
}
