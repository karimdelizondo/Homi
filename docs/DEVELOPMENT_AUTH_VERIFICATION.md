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
