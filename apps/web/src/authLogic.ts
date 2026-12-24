const GOOGLE_ERRORS: Record<string, string> = {
  GOOGLE_CANCELLED: 'Google sign-in was cancelled.',
  GOOGLE_ACCOUNT_MISMATCH: 'This email is already linked to a different Google account.',
  GOOGLE_EMAIL_UNVERIFIED: 'Google has not verified that email address yet. Verify it with Google, then try again.',
  GOOGLE_NOT_CONFIGURED: 'Google sign-in is not available right now.'
};

/** The message for a failed Google sign-in, which returns to the app as ?authError=CODE. */
export function readAuthError(search: string): string {
  const code = new URLSearchParams(search).get('authError');
  if (!code) return '';
  return (Object.hasOwn(GOOGLE_ERRORS, code) && GOOGLE_ERRORS[code]) || 'Google sign-in did not work. Please try again.';
}

/** Keeps only digits, so a code pasted as "123 456" still works. */
export const cleanCode = (value: string) => value.replace(/\D/g, '').slice(0, 6);
