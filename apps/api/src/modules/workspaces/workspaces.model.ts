import mongoose, { Schema, type Document, type Types } from 'mongoose';
import {
  WorkspaceRoleEnum,
  type UserSummary,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceRole
} from '@conote/contracts';

export interface WorkspaceDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  ownerId: Types.ObjectId;
  isArchived: boolean;
  pageTreeRevision?: number;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceSchema = new Schema<WorkspaceDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    isArchived: {
      type: Boolean,
      default: false
    },
    pageTreeRevision: {
      type: Number,
      default: 0,
      select: false
    }
  },
  {
    collection: 'workspaces',
    timestamps: true
  }
);

export const WorkspaceModel =
  (mongoose.models.Workspace as mongoose.Model<WorkspaceDocument> | undefined) ??
  mongoose.model<WorkspaceDocument>('Workspace', workspaceSchema);

export interface WorkspaceMembershipDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceMembershipSchema = new Schema<WorkspaceMembershipDocument>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    role: {
      type: String,
      enum: WorkspaceRoleEnum.options,
      required: true
    }
  },
  {
    collection: 'workspace_memberships',
    timestamps: true
  }
);

workspaceMembershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export const WorkspaceMembershipModel =
  (mongoose.models.WorkspaceMembership as mongoose.Model<WorkspaceMembershipDocument> | undefined) ??
  mongoose.model<WorkspaceMembershipDocument>('WorkspaceMembership', workspaceMembershipSchema);

export interface WorkspaceLean {
  _id: Types.ObjectId | string;
  name: string;
  slug: string;
  ownerId: Types.ObjectId | string;
  isArchived: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface WorkspaceMembershipLean {
  _id: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  role: WorkspaceRole;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toWorkspaceDto(workspace: WorkspaceLean, role?: WorkspaceRole): Workspace {
  return {
    id: String(workspace._id),
    name: workspace.name,
    slug: workspace.slug,
    ownerId: String(workspace.ownerId),
    isArchived: workspace.isArchived,
    ...(role ? { role } : {}),
    createdAt:
      workspace.createdAt instanceof Date
        ? workspace.createdAt.toISOString()
        : workspace.createdAt,
    updatedAt:
      workspace.updatedAt instanceof Date
        ? workspace.updatedAt.toISOString()
        : workspace.updatedAt
  };
}

export function toWorkspaceMemberDto(
  membership: WorkspaceMembershipLean,
  user?: UserSummary
): WorkspaceMember {
  return {
    id: String(membership._id),
    workspaceId: String(membership.workspaceId),
    userId: String(membership.userId),
    role: membership.role,
    ...(user ? { user } : {}),
    createdAt:
      membership.createdAt instanceof Date
        ? membership.createdAt.toISOString()
        : membership.createdAt,
    updatedAt:
      membership.updatedAt instanceof Date
        ? membership.updatedAt.toISOString()
        : membership.updatedAt
  };
}
