import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import type {
  AuthOptions,
  AuthResponseData,
  LoginRequest,
  LogoutAllResponseData,
  RegisterRequest,
  ResetPasswordRequest,
  Session
} from '@conote/contracts';
import { config, isEmailEnabled, isGoogleSignInEnabled } from '../../config/index.js';
import { withOptionalTransaction } from '../../db/transaction.js';
import {
  generateOpaqueToken,
  hashPassword,
  hashRefreshToken,
  parseDurationToMs,
  pickPresenceColor,
  signAccessToken,
  verifyPassword
} from '../../lib/crypto.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { toPublicUser, UserModel, type UserLean } from '../users/users.model.js';
import { consumeEmailCode, sendEmailCode } from './emailCode.service.js';
import type { GoogleProfile } from './google.service.js';
import { RefreshTokenModel } from './refreshToken.model.js';
import { SessionModel, toSessionDto, type SessionLean } from './session.model.js';

export interface SessionRequestContext {
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface AuthSessionResult extends AuthResponseData {
  refreshToken: string;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

async function revokeSessionAndFamily(
  sessionId: Types.ObjectId | string,
  familyId: string,
  reason: 'logout' | 'token_reuse' | 'user_revoked',
  now: Date
): Promise<void> {
  await withOptionalTransaction(async (dbSession) => {
    const opts = dbSession ? { session: dbSession } : undefined;
    await SessionModel.updateOne(
      { _id: sessionId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: reason } },
      opts
    ).exec();

    await RefreshTokenModel.updateMany(
      { familyId, revokedAt: null },
      { $set: { revokedAt: now } },
      opts
    ).exec();
  });
}

async function issueSessionTokens(
  user: UserLean,
  context?: SessionRequestContext
): Promise<AuthSessionResult> {
  const userDto = toPublicUser(user);
  const familyId = randomUUID();
  const refreshToken = generateOpaqueToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + parseDurationToMs(config.REFRESH_TOKEN_EXPIRES_IN));

  const sessionId = await withOptionalTransaction(async (dbSession) => {
    const createOpts = dbSession ? { session: dbSession } : undefined;
    const [createdSession] = await SessionModel.create(
      [
        {
          userId: user._id,
          familyId,
          userAgent: context?.userAgent ?? null,
          ipAddress: context?.ipAddress ?? null,
          lastUsedAt: now,
          expiresAt,
          revokedAt: null,
          revokedReason: null
        }
      ],
      createOpts
    );

    try {
      await RefreshTokenModel.create(
        [
          {
            sessionId: createdSession._id,
            userId: user._id,
            tokenHash,
            familyId,
            expiresAt
          }
        ],
        createOpts
      );
    } catch (error) {
      if (!dbSession) {
        await SessionModel.deleteOne({ _id: createdSession._id }).exec().catch(() => undefined);
      }
      throw error;
    }

    return String(createdSession._id);
  });

  const accessToken = signAccessToken({
    userId: userDto.id,
    email: userDto.email,
    sessionId
  });

  return {
    user: userDto,
    accessToken,
    refreshToken
  };
}

export function getAuthOptions(): AuthOptions {
  return { google: isGoogleSignInEnabled(), emailCodes: isEmailEnabled() };
}

function assertEmailEnabled(): void {
  if (!isEmailEnabled()) {
    throw new AppError('Email delivery is not set up on this server', 503, 'EMAIL_NOT_CONFIGURED');
  }
}

export async function requestRegistrationCode(email: string): Promise<void> {
  assertEmailEnabled();
  if (await UserModel.findOne({ email }).lean().exec()) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_ALREADY_EXISTS');
  }
  await sendEmailCode(email, 'register');
}

/** Behaves the same whether or not the account exists, so it cannot be used to look up users. */
export async function requestPasswordResetCode(email: string): Promise<void> {
  assertEmailEnabled();
  const user = await UserModel.findOne({ email }).lean().exec();
  await sendEmailCode(email, 'reset', { accountExists: Boolean(user) });
}

export async function resetPassword(
  input: ResetPasswordRequest,
  context?: SessionRequestContext
): Promise<AuthSessionResult> {
  assertEmailEnabled();
  await consumeEmailCode(input.email, 'reset', input.code);
  const user = await UserModel.findOneAndUpdate(
    { email: input.email },
    { $set: { passwordHash: await hashPassword(input.password), emailVerifiedAt: new Date() } },
    { returnDocument: 'after' }
  )
    .lean<UserLean>()
    .exec();
  if (!user) {
    throw new AppError('That code is wrong or has expired', 400, 'INVALID_CODE');
  }
  await logoutAllSessions(String(user._id));
  return issueSessionTokens(user, context);
}

async function findOrCreateGoogleUser(profile: GoogleProfile): Promise<UserLean> {
  const linked = await UserModel.findOne({ googleId: profile.googleId }).lean<UserLean>().exec();
  if (linked) return linked;

  const existing = await UserModel.findOne({ email: profile.email }).lean<UserLean>().exec();
  if (!existing) {
    const created = await UserModel.create({
      email: profile.email,
      passwordHash: null,
      emailVerifiedAt: new Date(),
      googleId: profile.googleId,
      fullName: profile.fullName,
      avatarUrl: null,
      color: pickPresenceColor(profile.email)
    });
    return created.toObject() as UserLean;
  }

  // If nobody ever proved they own this address, its password may belong to someone else.
  const wasUnverified = !existing.emailVerifiedAt;
  const updated = await UserModel.findOneAndUpdate(
    { _id: existing._id, googleId: null },
    {
      $set: {
        googleId: profile.googleId,
        ...(wasUnverified ? { emailVerifiedAt: new Date(), passwordHash: null } : {})
      }
    },
    { returnDocument: 'after' }
  )
    .lean<UserLean>()
    .exec();
  if (!updated) {
    throw new AppError('This email is linked to a different Google account', 409, 'GOOGLE_ACCOUNT_MISMATCH');
  }
  if (wasUnverified) await logoutAllSessions(String(updated._id));
  return updated;
}

export async function loginWithGoogle(
  profile: GoogleProfile,
  context?: SessionRequestContext
): Promise<AuthSessionResult> {
  try {
    return await issueSessionTokens(await findOrCreateGoogleUser(profile), context);
  } catch (error) {
    // Two first sign-ins at once: the other request created the account, so use it.
    if (!isDuplicateKeyError(error)) throw error;
    return issueSessionTokens(await findOrCreateGoogleUser(profile), context);
  }
}

export async function registerUser(
  input: RegisterRequest,
  context?: SessionRequestContext
): Promise<AuthSessionResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await UserModel.findOne({ email: normalizedEmail }).lean().exec();

  if (existing) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_ALREADY_EXISTS');
  }

  const verifyEmail = isEmailEnabled();
  if (verifyEmail) {
    if (!input.code) {
      throw new AppError('Enter the code we emailed you', 400, 'CODE_REQUIRED');
    }
    await consumeEmailCode(normalizedEmail, 'register', input.code);
  }

  const passwordHash = await hashPassword(input.password);
  const color = pickPresenceColor(normalizedEmail);

  try {
    const created = await UserModel.create({
      email: normalizedEmail,
      passwordHash,
      emailVerifiedAt: verifyEmail ? new Date() : null,
      fullName: input.fullName.trim(),
      avatarUrl: null,
      color
    });

    const userObj = created.toObject() as UserLean;
    return issueSessionTokens(userObj, context);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError('An account with this email already exists', 409, 'EMAIL_ALREADY_EXISTS');
    }
    throw error;
  }
}

export async function loginUser(
  input: LoginRequest,
  context?: SessionRequestContext
): Promise<AuthSessionResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await UserModel.findOne({ email: normalizedEmail })
    .select('+passwordHash')
    .lean<UserLean & { passwordHash: string | null }>()
    .exec();

  if (!user) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const isPasswordValid = await verifyPassword(input.password, user.passwordHash ?? '');
  if (!isPasswordValid) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  return issueSessionTokens(user, context);
}

export async function refreshAuthSession(
  rawRefreshToken: string,
  context?: SessionRequestContext
): Promise<AuthSessionResult> {
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const existing = await RefreshTokenModel.findOne({ tokenHash }).exec();

  if (!existing) {
    throw new AppError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  const now = new Date();
  if (existing.revokedAt !== null) {
    // Reuse of an already rotated/revoked token revokes the entire token family and session.
    await revokeSessionAndFamily(existing.sessionId, existing.familyId, 'token_reuse', now);
    await getRealtimeBroadcaster().disconnectSession(
      String(existing.sessionId),
      'REFRESH_TOKEN_REUSED'
    );
    throw new AppError('Refresh token has been revoked', 401, 'REFRESH_TOKEN_REUSED');
  }

  if (existing.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('Refresh token has expired', 401, 'REFRESH_TOKEN_EXPIRED');
  }

  const existingSession = await SessionModel.findById(existing.sessionId).lean<SessionLean>().exec();
  if (
    !existingSession ||
    existingSession.revokedAt !== null ||
    new Date(existingSession.expiresAt).getTime() <= now.getTime()
  ) {
    throw new AppError('Session has expired or been revoked', 401, 'SESSION_REVOKED');
  }

  const user = await UserModel.findById(existing.userId).lean<UserLean>().exec();
  if (!user) {
    throw new AppError('User account no longer exists', 401, 'UNAUTHORIZED');
  }

  const nextRefreshToken = generateOpaqueToken();
  const nextTokenHash = hashRefreshToken(nextRefreshToken);
  const nextExpiresAt = new Date(
    now.getTime() + parseDurationToMs(config.REFRESH_TOKEN_EXPIRES_IN)
  );

  await withOptionalTransaction(async (dbSession) => {
    const txOpts = dbSession ? { session: dbSession } : undefined;
    const claimed = await RefreshTokenModel.findOneAndUpdate(
      { _id: existing._id, revokedAt: null },
      { $set: { revokedAt: now, replacedByTokenHash: nextTokenHash } },
      { new: true, ...(txOpts ?? {}) }
    ).exec();

    if (!claimed) {
      await SessionModel.updateOne(
        { _id: existing.sessionId, revokedAt: null },
        { $set: { revokedAt: now, revokedReason: 'token_reuse' } },
        txOpts
      ).exec();
      await RefreshTokenModel.updateMany(
        { familyId: existing.familyId, revokedAt: null },
        { $set: { revokedAt: now } },
        txOpts
      ).exec();
      await getRealtimeBroadcaster().disconnectSession(
        String(existing.sessionId),
        'REFRESH_TOKEN_REUSED'
      );
      throw new AppError('Refresh token has been revoked', 401, 'REFRESH_TOKEN_REUSED');
    }

    const sessionUpdate: Record<string, unknown> = {
      lastUsedAt: now,
      expiresAt: nextExpiresAt
    };
    if (context?.userAgent) sessionUpdate.userAgent = context.userAgent;
    if (context?.ipAddress) sessionUpdate.ipAddress = context.ipAddress;

    await SessionModel.updateOne(
      { _id: existing.sessionId, revokedAt: null },
      { $set: sessionUpdate },
      txOpts
    ).exec();

    await RefreshTokenModel.create(
      [
        {
          sessionId: existing.sessionId,
          userId: user._id,
          tokenHash: nextTokenHash,
          familyId: existing.familyId,
          expiresAt: nextExpiresAt
        }
      ],
      txOpts
    );
  });

  const userDto = toPublicUser(user);
  const accessToken = signAccessToken({
    userId: userDto.id,
    email: userDto.email,
    sessionId: String(existing.sessionId)
  });

  return {
    user: userDto,
    accessToken,
    refreshToken: nextRefreshToken
  };
}

export async function logoutSession(options: {
  rawRefreshToken?: string;
  userId?: string;
  sessionId?: string;
}): Promise<{ loggedOut: boolean }> {
  const now = new Date();

  if (options.rawRefreshToken) {
    const tokenHash = hashRefreshToken(options.rawRefreshToken);
    const tokenRecord = await RefreshTokenModel.findOne({ tokenHash }).exec();
    if (tokenRecord) {
      await revokeSessionAndFamily(tokenRecord.sessionId, tokenRecord.familyId, 'logout', now);
      await getRealtimeBroadcaster().disconnectSession(String(tokenRecord.sessionId), 'LOGOUT');
      return { loggedOut: true };
    }
  }

  if (options.userId && options.sessionId) {
    await withOptionalTransaction(async (dbSession) => {
      const opts = dbSession ? { session: dbSession } : undefined;
      await SessionModel.updateOne(
        { _id: options.sessionId, userId: options.userId, revokedAt: null },
        { $set: { revokedAt: now, revokedReason: 'logout' } },
        opts
      ).exec();
      await RefreshTokenModel.updateMany(
        { sessionId: options.sessionId, userId: options.userId, revokedAt: null },
        { $set: { revokedAt: now } },
        opts
      ).exec();
    });
    await getRealtimeBroadcaster().disconnectSession(options.sessionId, 'LOGOUT');
  }

  return { loggedOut: true };
}

export async function logoutAllSessions(userId: string): Promise<LogoutAllResponseData> {
  const now = new Date();

  const revokedSessions = await withOptionalTransaction(async (dbSession) => {
    const opts = dbSession ? { session: dbSession } : undefined;
    const sessionRes = await SessionModel.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: 'logout_all' } },
      opts
    ).exec();

    await RefreshTokenModel.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: now } },
      opts
    ).exec();

    return sessionRes.modifiedCount ?? 0;
  });

  await getRealtimeBroadcaster().disconnectUser(userId, 'LOGOUT_ALL');

  return {
    loggedOut: true,
    revokedSessions
  };
}

export async function listUserSessions(
  userId: string,
  currentSessionId?: string
): Promise<Session[]> {
  const sessions = await SessionModel.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  })
    .sort({ lastUsedAt: -1 })
    .lean<SessionLean[]>()
    .exec();

  return sessions.map((session) => toSessionDto(session, currentSessionId));
}

export async function revokeUserSession(
  userId: string,
  sessionId: string
): Promise<{ revoked: true; sessionId: string }> {
  const existing = await SessionModel.findOne({ _id: sessionId, userId })
    .lean<SessionLean>()
    .exec();

  if (!existing) {
    throw new AppError('Session not found', 404, 'SESSION_NOT_FOUND');
  }

  if (existing.revokedAt === null) {
    await revokeSessionAndFamily(existing._id, existing.familyId, 'user_revoked', new Date());
    await getRealtimeBroadcaster().disconnectSession(String(existing._id), 'SESSION_REVOKED');
  }

  return {
    revoked: true,
    sessionId
  };
}
