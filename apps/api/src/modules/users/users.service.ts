import type { UpdateProfileRequest, User, UserSummary } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { toPublicUser, toUserSummary, UserModel, type UserLean } from './users.model.js';

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
    { new: true, runValidators: true }
  )
    .lean<UserLean>()
    .exec();

  if (!updated) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  return toPublicUser(updated);
}

export async function searchUsers(query: string): Promise<UserSummary[]> {
  const normalizedEmail = query.trim().toLowerCase();
  if (!EMAIL_FORMAT_REGEX.test(normalizedEmail)) {
    return [];
  }

  const user = await UserModel.findOne({ email: normalizedEmail }).lean<UserLean>().exec();
  return user ? [toUserSummary(user)] : [];
}
