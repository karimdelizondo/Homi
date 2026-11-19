# Development authentication investigation

## Verified

- Running public app configuration selects the Development Supabase URL, distinct
  from the original Homi project. Neither setting was changed.
- Supabase's public auth settings report email/password enabled, signup enabled,
  and email confirmation required.
- Development's admin user listing returned one account, with email confirmed.
  None of the five existing named test-credential sets matches that account.
  No credentials, account addresses, or tokens were printed.
- Login is sent directly to Supabase by the browser, not through Homi's API.
  Server HTTP 200 logs alone cannot establish a successful password login.

## Minimal client corrections

- Login accepts any nonempty password for server-side validation instead of
  incorrectly applying registration's eight-character minimum to existing users.
- Registration retains its existing password requirements.
- Email input is trimmed for login, signup, and recovery; passwords are untouched.
- Invalid-credential errors explain environment-specific accounts without
  revealing whether an address exists.
- Password update catches thrown errors and always clears its busy state.

These are confirmed client defects, but they do not establish the cause of the
reported user's rejected password. No existing account password, confirmation
state, household data, permissions, auth provider, or Stripe code was changed.

## Checks

- Five local authentication form tests passed.
- Homi TypeScript checks and all ten existing Stripe tests passed.
- Restarted the web workflow and visually verified the sign-in screen loads.
- Live registration, password sign-in, email delivery, recovery-link completion,
  and persisted login remain unverified: the available test credentials do not
  belong to Development. A dedicated test inbox and credentials are needed.
- SMTP configuration, full redirect allowlist, and admin auth settings are not
  exposed by the public settings endpoint. No management API connection is
  available; no changes to those settings were attempted.

## Live dedicated-account test

- The user supplied dedicated test credentials through Replit Secrets.
- The test address did not already exist in Development.
- Registration through the public Supabase signup API succeeded, returned a user,
  and returned no session, as expected with email confirmation enabled.
- An immediate password login returned HTTP 400 with `email_not_confirmed`.
  This is expected confirmation enforcement, not evidence of a wrong password.
- Email delivery and the confirmation link still require the inbox owner's
  verification. No admin confirmation override was used. Recovery was not
  requested yet to avoid sending competing links before confirmation.
- No existing accounts or household records were modified.

## Verification resend

- Added a login-screen resend action using `auth.resend` with `type: 'signup'`,
  trimmed email, and an explicit redirect based on the app origin/base path.
  Signup and recovery use the same redirect builder. No localhost URL is
  hardcoded. Supabase must also allow the current development URL; its effective
  allowlist and email templates were not independently inspected.
- One live resend to the dedicated test address returned HTTP 429 with
  `over_email_send_rate_limit`. No further resend requests were made.
- Password login still returned HTTP 400 `email_not_confirmed`.
- Seven auth helper tests and Homi TypeScript checks passed. The restarted
  sign-in screen visibly contains the resend button without browser errors.
  Email delivery, successful verification, final redirect, and verified login
  are not yet passed.
- Supabase's official SMTP documentation states the default provider only sends
  to organization team addresses and currently limits sending to two messages
  per hour. The observed rate limit does not establish this address's eligibility.
  Organization membership, SMTP settings, and provider-side Auth logs require
  dashboard/management access not available through the configured project keys.
- The user reports correcting the Development Site URL. No account deletion,
  confirmation bypass, production change, or paid service was used.

Reference: https://supabase.com/docs/guides/auth/auth-smtp
