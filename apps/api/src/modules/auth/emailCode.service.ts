import { randomInt, timingSafeEqual } from 'node:crypto';
import { hashRefreshToken } from '../../lib/crypto.js';
import { sendEmail } from '../../lib/email.js';
import { AppError } from '../../middleware/errorHandler.js';
import { EmailCodeModel, type EmailCodeDocument, type EmailCodePurpose } from './emailCode.model.js';

const MINUTE_MS = 60 * 1000;
export const CODE_TTL_MS = 10 * MINUTE_MS;
export const RESEND_WAIT_MS = MINUTE_MS;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_SENDS_PER_HOUR = 5;
const SEND_WINDOW_MS = 60 * MINUTE_MS;

/** Keyed hash: a plain hash of six digits could be reversed from a leaked database. */
function hashCode(email: string, purpose: EmailCodePurpose, code: string): string {
  return hashRefreshToken(`email-code:${purpose}:${email}:${code}`);
}

function tooSoon(): AppError {
  return new AppError('We just sent a code. Please wait a minute before asking for another.', 429, 'CODE_RECENTLY_SENT');
}

async function storeCode(email: string, purpose: EmailCodePurpose, codeHash: string): Promise<void> {
  const now = new Date();
  const existing = await EmailCodeModel.findOne({ email, purpose }).lean<EmailCodeDocument>().exec();
  if (existing && now.getTime() - existing.lastSentAt.getTime() < RESEND_WAIT_MS) throw tooSoon();

  const sameWindow =
    existing !== null && now.getTime() - existing.windowStartedAt.getTime() < SEND_WINDOW_MS;
  if (sameWindow && existing.sendCount >= MAX_SENDS_PER_HOUR) {
    throw new AppError('Too many codes requested. Please try again in an hour.', 429, 'CODE_LIMIT_REACHED');
  }
  const windowStartedAt = sameWindow ? existing.windowStartedAt : now;
  const next = {
    codeHash,
    attempts: 0,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
    lastSentAt: now,
    windowStartedAt,
    sendCount: sameWindow ? existing.sendCount + 1 : 1,
    purgeAt: new Date(windowStartedAt.getTime() + SEND_WINDOW_MS + CODE_TTL_MS)
  };

  // Matching on the record just read means only one of two simultaneous requests wins.
  if (existing) {
    const claimed = await EmailCodeModel.updateOne(
      { _id: existing._id, lastSentAt: existing.lastSentAt },
      { $set: next }
    ).exec();
    if (!claimed.modifiedCount) throw tooSoon();
    return;
  }
  try {
    await EmailCodeModel.create({ email, purpose, ...next });
  } catch (error) {
    if ((error as { code?: unknown }).code === 11000) throw tooSoon();
    throw error;
  }
}

function buildMessage(purpose: EmailCodePurpose, code: string): { subject: string; text: string } {
  const [subject, action] =
    purpose === 'register'
      ? ['Your CoNote sign-up code', 'finish creating your CoNote account']
      : ['Your CoNote password reset code', 'choose a new CoNote password'];
  return {
    subject,
    text: `${code} is your code to ${action}.\n\nIt works once and expires in 10 minutes. If you did not ask for it, you can ignore this email.`
  };
}

/**
 * With accountExists false, the limits apply but nothing is emailed, and a reset does not wait
 * for delivery. Neither the response nor its timing then shows whether an account exists.
 */
export async function sendEmailCode(
  email: string,
  purpose: EmailCodePurpose,
  options: { accountExists?: boolean } = {}
): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = hashCode(email, purpose, code);
  await storeCode(email, purpose, codeHash);
  if (options.accountExists === false) return;

  const delivery = sendEmail({ to: email, ...buildMessage(purpose, code) }).catch(async (error) => {
    // Nothing arrived, so let the person retry without the one-minute wait.
    await EmailCodeModel.updateOne({ email, purpose, codeHash }, { $set: { lastSentAt: new Date(0) } }).exec();
    throw error;
  });
  if (purpose === 'reset') {
    void delivery.catch(() => undefined); // sendEmail has already logged it.
    return;
  }
  await delivery;
}

export async function consumeEmailCode(
  email: string,
  purpose: EmailCodePurpose,
  code: string
): Promise<void> {
  // Counting the attempt before comparing keeps parallel guesses inside the limit.
  const record = await EmailCodeModel.findOneAndUpdate(
    { email, purpose, expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_CODE_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' }
  )
    .lean<EmailCodeDocument>()
    .exec();

  const expected = Buffer.from(record?.codeHash ?? '');
  const actual = Buffer.from(hashCode(email, purpose, code));
  if (record && expected.length === actual.length && timingSafeEqual(expected, actual)) {
    const claimed = await EmailCodeModel.deleteOne({ _id: record._id, codeHash: record.codeHash }).exec();
    if (claimed.deletedCount) return;
  }
  throw new AppError('That code is wrong or has expired', 400, 'INVALID_CODE');
}
