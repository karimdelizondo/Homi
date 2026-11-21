# Simulated purchases and inventory updates

## Behavior

An administrator's **Record simulated purchase** action now applies the
proposal's saved package quantity to the selected household inventory item in
the same database transaction as the simulated receipt.

- One dish-soap package adds **1 bottle**.
- One toilet-paper package adds **12 rolls**.
- Two packages double both the estimate and the stock increase: **2 bottles**
  or **24 rolls**.
- For other inventory items, the proposal form starts at one inventory unit per
  package and allows the proposer to enter the package content.
- The household estimate is the per-package price multiplied by package count.
  The total is saved and split among roommates as before.
- The package count, not a Stripe Test Mode contribution, determines the
  simulated inventory increase. Test Mode contributions remain demonstrations
  only and never change inventory.
- A successful simulated purchase increases stock exactly once, logs an
  inventory activity event, increments the inventory version, and refreshes the
  Purchases, inventory, summary, and activity views.
- Existing simulated purchase records are not retroactively applied to stock.
  They remain in history with no recorded inventory adjustment.

This remains a **simulation**. It does not place a retailer order, confirm
delivery, or move real money. Retailer price, tax, delivery, and Calgary
availability remain unverified.

## Database migration

`supabase/migrations/016_m3_simulated_purchase_inventory.sql` is prepared for
manual review and installation. It is additive: it adds package fields and
inventory-change snapshots, backfills package metadata for existing proposals,
and replaces the simulated-purchase RPCs. It does not delete households,
profiles, inventory, proposals, payments, or purchase history. Existing mock
orders receive a zero inventory-change snapshot and are not replayed.

The database function:

- requires a household administrator;
- locks the proposal and inventory row;
- confirms the proposal is approved and the inventory item still exists;
- refuses to apply an old proposal if the item's name or unit changed after it
  was proposed, so the added quantity cannot be applied to a different item or
  unit;
- increments quantity, clears a manual low-stock flag only if quantity is now
  above the threshold, and writes the activity snapshot atomically;
- relies on the proposal's unique mock-order record so retries return the same
  receipt without incrementing stock again; and
- leaves direct inventory table writes blocked by existing RLS and grants.

## Manual activation

Do not run this file in the Replit terminal. To activate the feature:

1. Open the Supabase project that Homi currently uses (confirm the project name
   before continuing; do not select Homi Development by mistake).
2. Open **SQL Editor**, create a new query, and paste the full contents of
   `supabase/migrations/016_m3_simulated_purchase_inventory.sql`.
3. Review it, then run it manually. The final read-only checks should all return
   `true`.
4. Reopen Homi and test with a disposable proposal: approve one package, record
   the simulated purchase, then refresh Inventory and Activity. Verify one
   increment and one “restocked through a simulated purchase” event. Retry
   recording the same proposal and confirm the quantity does not increase a
   second time.

At implementation time, Homi's sanitized runtime configuration resolved to
Original Homi project reference `xutfsypqpznqqclccnot`. Confirm the selected
project in Supabase before running the SQL.

Before the migration is installed, the new proposal and inventory-aware record
actions fail closed with a setup message; they do not create a proposal or
receipt through an older database function that would omit the stock update.

## Verification status

- Local TypeScript checks and helper/API contract tests are run after the code
  changes.
- The SQL migration has **not** been executed by the agent.
- Live database behavior, RLS verification, and the stock increments remain
  unverified until the owner manually applies migration 016 and tests it in
  Homi.
