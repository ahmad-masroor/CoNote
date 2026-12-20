import { NotificationTypeSchema, type NotificationPreferences, type UpdateNotificationPreferencesRequest } from '@conote/contracts';
import type { SidebarPreferences, SidebarPreferencesResponse, UpdateProfileRequest, UpdateSidebarPreferencesRequest, User } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { toPublicUser, UserModel, type UserLean } from './users.model.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { UserWorkspacePreferencesModel, toSidebarPreferences } from './userWorkspacePreferences.model.js';

export async function getUserProfileById(userId: string): Promise<User> {
  const user = await UserModel.findById(userId).lean<UserLean>().exec();
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }
  return toPublicUser(user);
}

export async function updateUserProfile(
  userId: string,
  updates: UpdateProfileRequest
): Promise<User> {
  const updateFields: Partial<{ fullName: string; avatarUrl: string | null; color: string }> = {};

  if (updates.fullName !== undefined) {
    updateFields.fullName = updates.fullName;
  }
  if (updates.avatarUrl !== undefined) {
    updateFields.avatarUrl = updates.avatarUrl;
  }
  if (updates.color !== undefined) {
    updateFields.color = updates.color;
  }

  const updated = await UserModel.findByIdAndUpdate(
    userId,
    { $set: updateFields },
    { returnDocument: 'after', runValidators: true }
  )
    .lean<UserLean>()
    .exec();

  if (!updated) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  return toPublicUser(updated);
}

export async function getSidebarPreferences(userId: string, workspaceId: string): Promise<SidebarPreferencesResponse> {
  await assertWorkspaceAccess(workspaceId, userId);
  const preferences = await UserWorkspacePreferencesModel.findOne({ userId, workspaceId })
    .lean()
    .exec();
  return toSidebarPreferences(preferences);
}

export async function updateSidebarPreferences(
  userId: string,
  workspaceId: string,
  updates: UpdateSidebarPreferencesRequest
): Promise<SidebarPreferencesResponse> {
  await assertWorkspaceAccess(workspaceId, userId);
  const updateFields: Partial<SidebarPreferences> = {};
  if (updates.collapsedPageIds !== undefined) updateFields.collapsedPageIds = [...new Set(updates.collapsedPageIds)];
  if (updates.favoritePageIds !== undefined) updateFields.favoritePageIds = [...new Set(updates.favoritePageIds)];
  if (updates.recentPageIds !== undefined) updateFields.recentPageIds = [...new Set(updates.recentPageIds)].slice(0, 8);

  const preferences = await UserWorkspacePreferencesModel.findOneAndUpdate(
    { userId, workspaceId },
    { $set: updateFields },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
  ).lean().exec();
  return toSidebarPreferences(preferences);
}

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const user = await UserModel.findById(userId).select('mutedNotificationTypes').lean<{ mutedNotificationTypes?: string[] }>();
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  const muted = new Set(user.mutedNotificationTypes ?? []);
  return Object.fromEntries(NotificationTypeSchema.options.map(type => [type, !muted.has(type)])) as NotificationPreferences;
}

export async function updateNotificationPreferences(
  userId: string,
  updates: UpdateNotificationPreferencesRequest
): Promise<NotificationPreferences> {
  const next = { ...await getNotificationPreferences(userId), ...updates };
  const muted = NotificationTypeSchema.options.filter(type => !next[type]);
  await UserModel.updateOne({ _id: userId }, { $set: { mutedNotificationTypes: muted } });
  return next;
}
