import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config, isGoogleSignInEnabled } from '../../config/index.js';
import { generateOpaqueToken } from '../../lib/crypto.js';
import { AppError } from '../../middleware/errorHandler.js';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const RETURN_TO_REGEX = /^\/[\w\-/]{0,300}$/;
export const GOOGLE_FLOW_TTL_MS = 10 * 60 * 1000;

export interface GoogleProfile {
  googleId: string;
  email: string;
  fullName: string;
}

const FlowSchema = z.object({
  tokenType: z.literal('google_flow'),
  state: z.string(),
  nonce: z.string(),
  verifier: z.string(),
  returnTo: z.string()
});

const IdTokenSchema = z.object({
  iss: z.string().refine((value) => GOOGLE_ISSUERS.includes(value)),
  aud: z.string(),
  sub: z.string().min(1),
  exp: z.number(),
  nonce: z.string(),
  email: z.string().trim().toLowerCase().email(),
  email_verified: z.boolean(),
  name: z.string().optional()
});

function failed(reason: string): AppError {
  return new AppError(reason, 400, 'GOOGLE_SIGN_IN_FAILED');
}

function assertEnabled(): void {
  if (!isGoogleSignInEnabled()) {
    throw new AppError('Google sign-in is not set up on this server', 503, 'GOOGLE_NOT_CONFIGURED');
  }
}

function redirectUri(): string {
  return `${config.API_PUBLIC_URL}/api/v1/auth/google/callback`;
}

/** The flow token goes in an HttpOnly cookie, tying Google's reply to the browser that started. */
export function createGoogleSignIn(returnTo: unknown): { url: string; flowToken: string } {
  assertEnabled();
  const state = generateOpaqueToken(24);
  const nonce = generateOpaqueToken(24);
  const verifier = generateOpaqueToken(48);
  const flowToken = jwt.sign(
    {
      tokenType: 'google_flow',
      state,
      nonce,
      verifier,
      returnTo: typeof returnTo === 'string' && RETURN_TO_REGEX.test(returnTo) ? returnTo : '/'
    },
    config.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: GOOGLE_FLOW_TTL_MS / 1000 }
  );
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account'
  }).toString();
  return { url: url.toString(), flowToken };
}

function readFlow(flowToken: unknown): z.infer<typeof FlowSchema> {
  try {
    return FlowSchema.parse(jwt.verify(String(flowToken), config.JWT_SECRET, { algorithms: ['HS256'] }));
  } catch {
    throw failed('Missing or expired sign-in cookie');
  }
}

async function exchangeCode(code: string, verifier: string): Promise<string> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.GOOGLE_CLIENT_ID!,
      client_secret: config.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
      code_verifier: verifier
    }),
    signal: AbortSignal.timeout(10_000)
  });
  const body = (await response.json().catch(() => null)) as { id_token?: unknown; error?: unknown } | null;
  if (!response.ok || typeof body?.id_token !== 'string') {
    throw failed(`Google rejected the code exchange: ${response.status} ${String(body?.error ?? '')}`);
  }
  return body.id_token;
}

export async function completeGoogleSignIn(
  query: Record<string, unknown>,
  flowToken: unknown
): Promise<{ profile: GoogleProfile; returnTo: string }> {
  assertEnabled();
  const flow = readFlow(flowToken);
  if (query.state !== flow.state) throw failed('State does not match');
  if (query.error === 'access_denied') {
    throw new AppError('Google sign-in was cancelled', 400, 'GOOGLE_CANCELLED');
  }
  if (typeof query.code !== 'string' || !query.code) throw failed('Google returned no code');

  // The ID token comes straight from Google over TLS, so OpenID Connect (3.1.3.7) lets the
  // TLS connection stand in for checking its signature. The claims still have to be checked.
  const parsed = IdTokenSchema.safeParse(jwt.decode(await exchangeCode(query.code, flow.verifier)));
  if (!parsed.success) throw failed('Google returned an unexpected ID token');
  const claims = parsed.data;
  if (claims.aud !== config.GOOGLE_CLIENT_ID) throw failed('ID token is for another app');
  if (claims.nonce !== flow.nonce) throw failed('Nonce does not match');
  if (claims.exp * 1000 <= Date.now()) throw failed('ID token has expired');
  if (!claims.email_verified) {
    throw new AppError('Google has not verified this email address', 403, 'GOOGLE_EMAIL_UNVERIFIED');
  }

  return {
    profile: {
      googleId: claims.sub,
      email: claims.email,
      fullName: (claims.name?.trim() || claims.email.split('@')[0]).slice(0, 100)
    },
    returnTo: flow.returnTo
  };
}
