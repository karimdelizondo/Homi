# Reusable household invitations

**Status:** Code and migration prepared; migration 011 has not been applied to
Supabase. Database-backed behavior and acceptance tests remain unverified.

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

## Verification

Source-level checks are in
`artifacts/api-server/test/household-invites.test.mjs`. They check function
authorization, locking order, reusable redemption, duplicate protection,
expiry/revocation checks, the five-member limit, API wiring, and user-facing
copy. These checks do not execute PostgreSQL functions.

Still required after the owner reviews and manually applies migration 011 to
the intended Supabase project:

1. Join two different test accounts using the same invitation.
2. Retry with an account that already joined and confirm no duplicate
   membership is created.
3. Fill an isolated test household to five members; confirm a sixth join is
   rejected with the exact capacity message.
4. Revoke a link as admin and confirm it fails; confirm a non-admin cannot
   revoke it.
5. Confirm an expired link is rejected.
6. Race two isolated test users for the final slot; exactly one should join.
7. Confirm the members see the same inventory and household data.

No SQL was executed and no production or household data was changed while
preparing this update.
