import { z } from 'zod';

export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export const UserSummarySchema = z.object({
  id: z.string(),
  email: z.string().email(),
  fullName: z.string().min(1),
  avatarUrl: z.string().url().nullable().optional(),
  color: z.string().regex(HEX_COLOR_REGEX)
});

export type UserSummary = z.infer<typeof UserSummarySchema>;

export const UserSchema = UserSummarySchema.extend({
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type User = z.infer<typeof UserSchema>;

const EmailSchema = z.string().trim().toLowerCase().email('Valid email address is required');
const NewPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');
const EmailCodeSchema = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email');

export const RegisterRequestSchema = z
  .object({
    email: EmailSchema,
    password: NewPasswordSchema,
    fullName: z
      .string()
      .trim()
      .min(1, 'Full name is required')
      .max(100, 'Full name must be at most 100 characters'),
    /** Required when the server has email delivery configured (see AuthOptions.emailCodes). */
    code: EmailCodeSchema.optional()
  })
  .strict();

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const EmailCodeRequestSchema = z.object({ email: EmailSchema }).strict();

export type EmailCodeRequest = z.infer<typeof EmailCodeRequestSchema>;

export const ResetPasswordRequestSchema = z
  .object({ email: EmailSchema, code: EmailCodeSchema, password: NewPasswordSchema })
  .strict();

export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;

/** Which optional sign-in methods this server has been configured for. */
export const AuthOptionsSchema = z.object({ google: z.boolean(), emailCodes: z.boolean() });

export type AuthOptions = z.infer<typeof AuthOptionsSchema>;

export const LoginRequestSchema = z
  .object({
    email: EmailSchema,
    password: z
      .string()
      .min(1, 'Password is required')
      .max(128, 'Password must be at most 128 characters')
  })
  .strict();

export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const UpdateProfileRequestSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Full name must not be empty')
      .max(100, 'Full name must be at most 100 characters')
      .optional(),
    avatarUrl: z
      .string()
      .trim()
      .url('avatarUrl must be a valid URL')
      .max(2048)
      .refine((value) => {
        const protocol = new URL(value).protocol;
        return protocol === 'http:' || protocol === 'https:';
      }, 'avatarUrl must use HTTP or HTTPS')
      .nullable()
      .optional(),
    color: z.string().trim().regex(HEX_COLOR_REGEX, 'color must be a 6-digit hex color').optional()
  })
  .strict()
  .refine(
    (data) => data.fullName !== undefined || data.avatarUrl !== undefined || data.color !== undefined,
    { message: 'At least one profile field must be provided' }
  );

export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const AuthResponseDataSchema = z.object({
  user: UserSchema,
  accessToken: z.string()
});

export type AuthResponseData = z.infer<typeof AuthResponseDataSchema>;

export const SessionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userAgent: z.string().nullable(),
  ipAddress: z.string().nullable(),
  lastUsedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  isCurrent: z.boolean().optional()
});

export type Session = z.infer<typeof SessionSchema>;

export const LogoutAllResponseDataSchema = z.object({
  loggedOut: z.literal(true),
  revokedSessions: z.number().int().nonnegative()
});

export type LogoutAllResponseData = z.infer<typeof LogoutAllResponseDataSchema>;
