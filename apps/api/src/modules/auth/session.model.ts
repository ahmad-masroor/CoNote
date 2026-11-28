import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { Session } from '@conote/contracts';

export type SessionRevocationReason =
  | 'logout'
  | 'logout_all'
  | 'token_reuse'
  | 'user_revoked';

export interface SessionDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: SessionRevocationReason | null;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<SessionDocument>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    familyId: {
      type: String,
      required: true,
      unique: true
    },
    userAgent: {
      type: String,
      default: null,
      maxlength: 512
    },
    ipAddress: {
      type: String,
      default: null,
      maxlength: 128
    },
    lastUsedAt: {
      type: Date,
      required: true,
      default: () => new Date()
    },
    expiresAt: {
      type: Date,
      required: true
    },
    revokedAt: {
      type: Date,
      default: null
    },
    revokedReason: {
      type: String,
      enum: ['logout', 'logout_all', 'token_reuse', 'user_revoked', null],
      default: null
    }
  },
  {
    collection: 'sessions',
    timestamps: true
  }
);

sessionSchema.index({ userId: 1, revokedAt: 1, lastUsedAt: -1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SessionModel =
  (mongoose.models.Session as mongoose.Model<SessionDocument> | undefined) ??
  mongoose.model<SessionDocument>('Session', sessionSchema);

export interface SessionLean {
  _id: Types.ObjectId | string;
  userId: Types.ObjectId | string;
  familyId: string;
  userAgent?: string | null;
  ipAddress?: string | null;
  lastUsedAt: Date | string;
  expiresAt: Date | string;
  revokedAt: Date | string | null;
  revokedReason?: SessionRevocationReason | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toSessionDto(session: SessionLean, currentSessionId?: string): Session {
  const id = String(session._id);
  return {
    id,
    userId: String(session.userId),
    userAgent: session.userAgent ?? null,
    ipAddress: session.ipAddress ?? null,
    lastUsedAt:
      session.lastUsedAt instanceof Date ? session.lastUsedAt.toISOString() : session.lastUsedAt,
    expiresAt:
      session.expiresAt instanceof Date ? session.expiresAt.toISOString() : session.expiresAt,
    createdAt:
      session.createdAt instanceof Date ? session.createdAt.toISOString() : session.createdAt,
    ...(currentSessionId ? { isCurrent: id === currentSessionId } : {})
  };
}
