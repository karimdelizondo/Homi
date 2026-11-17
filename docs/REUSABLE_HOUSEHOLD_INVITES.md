# Reusable household invitations

**Status:** Migrations 011 and 012 are installed in Homi. Reusable 24-character
invites were live-tested with an isolated household. Migration 013 is prepared
but not applied; it reduces new codes to 16 characters. The five-member limit,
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
- Migration `012_short_invite_codes.sql` changes new codes to 24 hexadecimal
  characters. It accepts both new codes and existing 64-character links,
  including grouped codes. It replaces invitation functions only; it does not
  rewrite invitation rows or change RLS policies.
- Migration `013_compact_invite_links.sql` is prepared but not applied. It will
  issue 16-character case-sensitive URL-safe codes (about 90 random bits),
  display them in four-character groups, and issue `/j/<code>` links. It will
  continue accepting existing 24- and 64-character codes until expiry or
  revocation. The app accepts both current and future code formats and retains
  support for older query-string invite links.

## Verification

Source-level checks are in
`artifacts/api-server/test/household-invites.test.mjs`. They check function
authorization, locking order, reusable redemption, duplicate protection,
expiry/revocation checks, the five-member limit, API wiring, and user-facing
copy. These checks do not execute PostgreSQL functions.

### Live test results

The owner confirmed the migrations were installed in Homi and approved
disposable tests there. Five configured credential entries resolved to only
three distinct test accounts, so the tests verified reuse for three total
household members, not the full five-member capacity.

- Created a temporary household and one invitation.
- Two different test accounts joined using the same invitation; both requests
  returned HTTP 200.
- A repeat join by an account already in the test household returned HTTP 400.
- The household still had exactly three members after the rejected repeat.
- Deleted the temporary household successfully (HTTP 204). No existing
  household was used or changed.
- After migration 012, Supabase issued a 24-character lowercase hexadecimal
  code. An uppercase, hyphen-grouped version joined one test account; the raw
  code joined a second distinct account. Both returned HTTP 200.
- Repeating the grouped code as an existing member returned HTTP 400; the
  household remained at exactly three members and was then deleted (HTTP 204).
- Preview checks confirmed that unauthenticated visits to `/join` and `/j`
  invite links retain the invite and show the sign-in prompt.
- Legacy 64-character code acceptance was reviewed in SQL and source tests but
  has not been exercised against a live legacy invitation.
- Migration 013 has not been installed or live-tested. Until it is applied,
  Homi continues to issue 24-character codes.

### Still unverified

1. Fill a household to five members and confirm a sixth distinct user is
   rejected with the exact capacity message.
2. Revoke a link as admin; confirm it fails afterward and a non-admin cannot
   revoke it.
3. Confirm an expired link is rejected.
4. Race two isolated test users for the final slot; exactly one should join.
5. Confirm members see the same household inventory and data.

The Replit preview hostname itself cannot be shortened in app code. A custom
domain would be needed to materially shorten that part of the invite URL.
