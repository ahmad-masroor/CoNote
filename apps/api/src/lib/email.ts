import { config } from '../config/index.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from './logger.js';

const RESEND_URL = 'https://api.resend.com/emails';

/** Sends over HTTPS because Render's free plan blocks the SMTP ports. */
export async function sendEmail(message: { to: string; subject: string; text: string }): Promise<void> {
  let reason: string;
  try {
    const response = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from: config.EMAIL_FROM, ...message }),
      signal: AbortSignal.timeout(10_000)
    });
    if (response.ok) return;
    const body = (await response.json().catch(() => null)) as { name?: string } | null;
    reason = `${response.status} ${body?.name ?? ''}`.trim();
  } catch (error) {
    reason = error instanceof Error ? error.name : 'unknown';
  }
  // Log the provider's error type only: never the recipient or the code.
  logger.error('Email delivery failed', { reason });
  throw new AppError('We could not send the email. Please try again in a moment.', 502, 'EMAIL_SEND_FAILED');
}
