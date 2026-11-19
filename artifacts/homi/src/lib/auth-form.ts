export type AuthMode = 'login' | 'register' | 'forgot';

export function validAuthForm(mode: AuthMode, email: string, password: string, name: string) {
  return email.trim().includes('@')
    && (mode === 'forgot' || (mode === 'login' ? password.length > 0 : password.length >= 8))
    && (mode !== 'register' || name.trim().length > 0);
}

export function authErrorMessage(error: unknown): string {
  const e = error as { code?: string; message?: string } | null;
  if (e?.code === 'invalid_credentials') {
    return 'The email or password was not accepted. Use an account registered in this Homi environment, or choose Forgot? to reset its password.';
  }
  if (e?.code === 'email_not_confirmed') {
    return 'Your email is not verified yet. Check your inbox for the confirmation link.';
  }
  return e?.message || 'Authentication could not finish. Check your connection and try again.';
}
