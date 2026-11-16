# Safe household deletion — pre-implementation audit

## Current status

Deletion behavior has **not** been implemented, and no deletion RPC has been
called. No household was created for testing. The five existing households
remain untouched.

The local migration history is not a complete source of truth for the live
development database: `supabase/migrations/008_m4_notifications.sql` is tracked
as a one-byte empty file, while the earlier Supabase verification export
confirmed that the notifications table, policies, triggers, and Realtime
publication are installed. The live notifications foreign keys and policies
must be inspected before adding destructive behavior. This is the stop
condition required by the deletion task.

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
- The notification schema cannot be confirmed from the empty local migration
  file. The Supabase verification row alone proves installation flags, not the
  live notification foreign-key actions or policy expressions.

## Read-only next step

Run `docs/SAFE_HOUSEHOLD_DELETION_SCHEMA_AUDIT.sql` in the **development**
Supabase SQL Editor and share the exported row. It only reads PostgreSQL
catalogs; it does not create test data, call an RPC, or alter rows, permissions,
or schema.
