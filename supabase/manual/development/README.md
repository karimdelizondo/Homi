# Homi Development: Crossmint schema preparation

This sequence is **only for the Homi Development Supabase project**. It does
not apply itself, does not touch Original Homi, and does not enable Crossmint.
The existing adapter, API routes, UI, and mock tests are reused.

## Reported application status

On 2026-11-27, the project owner reported that files 016, 017, the Development
`shelf_suggestions` compatibility file, and 019 had been applied to Homi
Development and that the SQL verification checks passed. This is recorded as a
user-reported result, not an independent live database check. Re-run the
read-only checks in the intended Supabase project before relying on its current
schema. No corresponding status is claimed for Original Homi.

## Before running SQL

1. Confirm the Supabase dashboard is showing **Homi Development** (verify its
   project reference before opening SQL Editor).
2. Confirm you have a recoverable Development backup. If you cannot confirm a
   backup on the Free plan, stop before applying schema changes.
3. Run each file separately in the Development SQL Editor, in this exact order:

   1. `supabase/migrations/016_m3_simulated_purchase_inventory.sql`
   2. `supabase/migrations/017_purchasing_agent.sql`
   3. `supabase/manual/development/crossmint_shelf_compatibility.sql`
   4. `supabase/migrations/019_crossmint_agent_checkouts.sql`

   These are the existing 016, 017, and 019 implementations plus one
   Development-only compatibility table. Do **not** run
   `supabase/migrations/018_purchasing_agent_automation.sql`.

4. Stop if any migration raises an error or any preflight check stops. Do not
   skip a failed step or run a later file out of order.

## Scope and data effects

- Migration 016 adds package/receipt metadata and the existing guarded
  simulated-purchase RPC. It backfills proposal metadata but does not change
  inventory quantities, household membership, payments, or existing orders.
- Migration 017 adds the Purchasing Agent tables, sample-only catalog,
  functions, RLS, approval protections, and household deletion safeguards. It
  initializes `inventory_items.par_level` from each item's existing threshold;
  it does not change current quantities or create household proposals/orders.
- The Development-only compatibility file above creates an empty, member-readable,
  client/service-write-blocked `shelf_suggestions` compatibility table. It
  installs no cron tables, scheduled automation, timezone changes, automation
  functions, or service-role writes.
- Migration 019 adds Crossmint reservation/status/input records and guarded
  RPCs, and updates the household-deletion allowlist. It does not call
  Crossmint, create checkout sessions, charge money, or store payment details.
- Migration 018 is intentionally excluded. Do not apply these files to
  Original Homi.

## After the sequence

The final SELECT in migration 019 should report enabled RLS, blocked direct
table writes, and available guarded RPCs. Then verify in the Homi Development
app's authenticated readiness view that migration availability is detected.
Keep `CROSSMINT_AGENT_CHECKOUTS_ENABLED` unset/false and both hard-coded
execution-safety gates closed. These migrations prepare the database; they do
not authorize live retailer execution.
