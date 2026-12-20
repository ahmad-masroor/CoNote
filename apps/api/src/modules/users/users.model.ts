import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { User, UserSummary } from '@conote/contracts';

export interface UserDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  email: string;
  passwordHash: string;
  fullName: string;
  avatarUrl: string | null;
  color: string;
  mutedNotificationTypes?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDocument>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    passwordHash: {
      type: String,
      required: true,
      select: false
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100
    },
    avatarUrl: {
      type: String,
      default: null
    },
    color: {
      type: String,
      required: true
    },
    mutedNotificationTypes: {
      type: [String],
      default: []
    }
  },
  {
    collection: 'users',
    timestamps: true
  }
);

export const UserModel =
  (mongoose.models.User as mongoose.Model<UserDocument> | undefined) ??
  mongoose.model<UserDocument>('User', userSchema);

export interface UserLean {
  _id: Types.ObjectId | string;
  email: string;
  fullName: string;
  avatarUrl?: string | null;
  color: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toUserSummary(user: Pick<UserLean, '_id' | 'email' | 'fullName' | 'avatarUrl' | 'color'>): UserSummary {
  return {
    id: String(user._id),
    email: user.email,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl ?? null,
    color: user.color
  };
}

export function toPublicUser(user: UserLean): User {
  return {
    ...toUserSummary(user),
    createdAt: user.createdAt instanceof Date ? user.createdAt.toISOString() : user.createdAt,
    updatedAt: user.updatedAt instanceof Date ? user.updatedAt.toISOString() : user.updatedAt
  };
}
