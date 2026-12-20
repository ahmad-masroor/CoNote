import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { SidebarPreferencesResponse } from '@conote/contracts';

export interface UserWorkspacePreferencesDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  collapsedPageIds: Types.ObjectId[];
  favoritePageIds: Types.ObjectId[];
  recentPageIds: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const preferencesSchema = new Schema<UserWorkspacePreferencesDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    collapsedPageIds: [{ type: Schema.Types.ObjectId, ref: 'Page' }],
    favoritePageIds: [{ type: Schema.Types.ObjectId, ref: 'Page' }],
    recentPageIds: [{ type: Schema.Types.ObjectId, ref: 'Page' }]
  },
  { collection: 'user_workspace_preferences', timestamps: true }
);

preferencesSchema.index({ userId: 1, workspaceId: 1 }, { unique: true });

export const UserWorkspacePreferencesModel =
  (mongoose.models.UserWorkspacePreferences as mongoose.Model<UserWorkspacePreferencesDocument> | undefined) ??
  mongoose.model<UserWorkspacePreferencesDocument>('UserWorkspacePreferences', preferencesSchema);

export function toSidebarPreferences(value?: {
  collapsedPageIds?: unknown;
  favoritePageIds?: unknown;
  recentPageIds?: unknown;
} | null): SidebarPreferencesResponse {
  const normalize = (items: unknown, limit = 1000): string[] =>
    Array.isArray(items)
      ? [...new Set(items.map(String))].slice(0, limit)
      : [];

  return {
    initialized: Boolean(value),
    collapsedPageIds: normalize(value?.collapsedPageIds),
    favoritePageIds: normalize(value?.favoritePageIds),
    recentPageIds: normalize(value?.recentPageIds, 8)
  };
}
