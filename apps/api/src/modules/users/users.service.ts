import type { UpdateProfileRequest, User } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { toPublicUser, UserModel, type UserLean } from './users.model.js';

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
