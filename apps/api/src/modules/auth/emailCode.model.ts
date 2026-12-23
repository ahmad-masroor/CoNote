import mongoose, { Schema, type Types } from 'mongoose';

export type EmailCodePurpose = 'register' | 'reset';

export interface EmailCodeDocument {
  _id: Types.ObjectId;
  email: string;
  purpose: EmailCodePurpose;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  lastSentAt: Date;
  /** Start of the hour that sendCount applies to. */
  windowStartedAt: Date;
  sendCount: number;
  /** Outlives expiresAt so the hourly send limit survives an expired code. */
  purgeAt: Date;
}

const emailCodeSchema = new Schema<EmailCodeDocument>(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    purpose: { type: String, enum: ['register', 'reset'], required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true },
    windowStartedAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1 },
    purgeAt: { type: Date, required: true }
  },
  { collection: 'email_codes' }
);

emailCodeSchema.index({ email: 1, purpose: 1 }, { unique: true });
emailCodeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const EmailCodeModel =
  (mongoose.models.EmailCode as mongoose.Model<EmailCodeDocument> | undefined) ??
  mongoose.model<EmailCodeDocument>('EmailCode', emailCodeSchema);
