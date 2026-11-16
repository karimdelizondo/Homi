# Safe household deletion — pre-implementation audit

## Current status

Deletion behavior has **not** been implemented, and no deletion RPC has been
called. No household was created for testing. The five existing households
remain untouched.

The local migration history is not a complete source of truth for the live
development database: `supabase/migrations/008_m4_notifications.sql` is tracked
as a one-byte empty file, while the earlier Supabase verification export
confirmed that the notifications table, policies, triggers, and Realtime
publication are installed. The new read-only catalog export confirmed the live
relationships and policies, but also found a household-deletion RPC that is
missing from the repository migration history. Its source and execution
privilege are therefore not tracked locally.

## Relationships visible in the checked-in migrations

- M1 household-owned records: `household_members`, `household_invites`,
  `inventory_items`, and `inventory_events` reference `households` without
  `ON DELETE CASCADE`. A parent delete alone would fail on these records.
- M3 purchase proposals, approvals, expense allocations, and simulated orders
  have household/proposal cascades. Their rows are household-scoped and should
  be explicitly targeted if deletion is later authorized.
- M1 `profiles` and Supabase `auth.users` are shared identity records and must
  be preserved. Household-owned audit rows may reference profiles, so those
  dependent rows must be removed before deleting a household.
- M2 daily AI usage and M3 monthly SerpApi usage are project-wide counters with
  no household ownership column. They must be preserved.
- The live notification row has `ON DELETE CASCADE` to households and a
  recipient-plus-current-membership read policy. Its table has RLS enabled.
- The live catalog export found `public.homi_delete_household(uuid)` as a
  `SECURITY DEFINER` function executable by `authenticated`. It locks the target
  and checks owner/admin authorization. Its fail-closed dependency guard does
  not allow the live M3/M4 child tables (`purchase_proposals`,
  `purchase_approvals`, `expense_allocations`, `mock_orders`, or
  `notifications`), so it should raise `23503` before reaching its DELETE
  statements. The function also mentions optional `agent_runs` and
  `restock_requests`, which were not present in the live FK/household-column
  output. It was not called.
- This deployed function is not present in the checked-in migration history.
  Replacing or adopting it would change an existing privileged function, so
  implementation is paused pending the owner's direction. No deletion RPC or
  UI changes have been made, and no deletion was attempted.

## Read-only next step

The live audit has been completed using
`docs/SAFE_HOUSEHOLD_DELETION_SCHEMA_AUDIT.sql`. Before implementation resumes,
confirm whether to replace the untracked live RPC with a reviewed migration
that includes the full live M1/M3/M4 dependency set. The RPC must not be called
against any existing household.
