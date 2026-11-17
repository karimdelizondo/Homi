# Reusable household invitations

**Status:** Migration 011 was applied to the Homi project as confirmed by the
owner. Reuse was live-tested with an isolated household; the five-member limit,
expiry, revocation, and concurrent-capacity behavior remain unverified.

## Root cause

The original `homi_join_household` function treated each invite as single-use.
It rejected any row with `used_at` set and set both `used_at` and `used_by`
after the first successful join. That made the second distinct roommate fail,
even though the household already had a five-member capacity check.

## Changes prepared

- `supabase/migrations/011_reusable_household_invites.sql` adds a nullable
  `revoked_at` column and replaces invite creation/redemption RPCs. New
  successful joins do not mark an invite as used, so distinct roommates can
  reuse the same token until it expires or an admin revokes it.
- The join RPC continues to lock the household before checking membership
  capacity. Simultaneous joins therefore serialize at the household row and
  cannot push the member count above five.
- A repeated join by an existing member is rejected before insertion.
- A new admin-only revoke RPC invalidates all active invitations for a
  household. Existing invitation rows and historical redemption values are
  not rewritten.
- The API now exposes a household-admin-only revoke endpoint, and the
  Household page includes a confirmation step before revoking active links.
- The onboarding and invite-card copy explains multi-use invitations and the
  24-hour expiry. Full-household responses use the requested exact message:
  `This household has reached its maximum of 5 members.`
- The existing household row-level security remains enabled. The migration
  does not change policies, table grants, household records, memberships, or
  inventory. It adds a nullable column and replaces functions only.
- Migration `012_short_invite_codes.sql` is prepared but not applied. It changes
  new codes to 24 hexadecimal characters, displayed in six four-character
  groups, and creates shorter `/join?i=...` links. The join function accepts
  both new codes and existing 64-character links, including grouped codes.
  Applying it replaces invitation functions only; it does not rewrite invite
  rows or change RLS policies.

## Verification

Source-level checks are in
`artifacts/api-server/test/household-invites.test.mjs`. They check function
authorization, locking order, reusable redemption, duplicate protection,
expiry/revocation checks, the five-member limit, API wiring, and user-facing
copy. These checks do not execute PostgreSQL functions.

### Live test results

The owner confirmed migration 011 was installed in Homi and approved a
disposable test there. Five configured credential entries resolved to only
three distinct test accounts, so the test verified reuse for three total
household members, not the full five-member capacity.

- Created a temporary household and one invitation.
- Two different test accounts joined using the same invitation; both requests
  returned HTTP 200.
- A repeat join by an account already in the test household returned HTTP 400.
- The household still had exactly three members after the rejected repeat.
- Deleted the temporary household successfully (HTTP 204). No existing
  household was used or changed.
- The shorter-code migration has not been applied or live-tested. Until
  migration 012 is manually installed, Supabase will continue issuing the
  existing 64-character codes.

### Still unverified

1. Fill a household to five members and confirm a sixth distinct user is
   rejected with the exact capacity message.
2. Revoke a link as admin; confirm it fails afterward and a non-admin cannot
   revoke it.
3. Confirm an expired link is rejected.
4. Race two isolated test users for the final slot; exactly one should join.
5. Confirm members see the same household inventory and data.
