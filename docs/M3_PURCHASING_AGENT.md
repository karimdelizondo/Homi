# M3 Purchasing Agent

## Current status

The Purchasing Agent interface and API implementation are in the Homi codebase.
The new SQL migration is prepared at
`supabase/migrations/017_purchasing_agent.sql`, but it has **not** been run in
Supabase. The feature's API returns a setup-required message until the reviewed
migration is installed. No Gemini request or database write was made during
implementation.

## What is implemented

- A responsive Purchasing Agent page is linked from the app navigation.
- Members can write a replenishment request. Gemini uses a bounded tool loop
  (maximum eight tool calls) to search sample products and prepare one proposal.
- The catalog has 42 clearly identified illustrative products across cleaning,
  pantry, personal care, paper goods, pet, and baby categories.
- Prices, stock labels, and retailer links are sample data. The retailer links
  are search pages, not verified individual product listings or local offers.
- Household preference checks filter avoided brands and matching restrictions.
  Defaults are created per household. A preference-editing interface is not
  included in this implementation.
- A grouped proposal is represented in the existing per-item purchase proposal
  tables, so the current administrator approval and exact integer-cent split
  logic is reused. The Agent page previews the current-member split and displays
  the saved split after approval.
- Only a household administrator can approve or reject a proposal, or submit
  the authorized simulation. The LLM has only `search_products` and
  `create_order_proposal` tools; it has no authorization, payment, or retailer
  ordering tool.
- Authorization saves the exact proposal SHA-256 snapshot, administrator,
  decision, and a 24-hour expiry. Material changes invalidate prior approval.
  Submission rechecks administrator role, snapshot, expiry, one-use status, and
  per-order and monthly limits in the database.
- The simulated submission calls Homi's existing atomic inventory-receipt
  function. It does not call Stripe, Crossmint, a retailer, or a payment
  service. Inventory changes only after an administrator records that
  simulated order.
- New tables are household-isolated with RLS; authenticated clients have no
  direct write grants. Legacy single-item decision and simulation RPCs reject
  Agent child proposals.
- The household deletion allowlist is extended for these new household records.
  Profiles and the project-wide Gemini quota table are not deleted.

## Migration review notes

Migration 017 creates Purchasing Agent tables, RLS policies, RPCs, a sample
catalog, and guards needed to reuse the existing single-item purchase workflow
without bypassing the parent authorization. It also replaces the existing
purchase-decision, simulated-inventory-update, and household-deletion function
definitions to add those guards and deletion allowlist entries.

The migration does not backfill or update existing household, profile,
inventory, purchase, contribution, notification, or photo records. It seeds
sample catalog rows only. It must be reviewed before manual installation in
the Supabase project Homi is currently configured to use (Original Homi). Do
not run it in Homi Development or Production without confirming the intended
target.

## Checks actually run

- Purchasing Agent helper tests: **4 passed**. These cover input bounds,
  excluded/avoided/restricted product filtering, duplicate or malformed
  proposal lines, and the absence of authorization/payment tools.
- Existing simulated-purchase inventory tests: **3 passed**, including
  package-quantity behavior and duplicate inventory-increment protection.
- API server, Homi frontend, and shared API-library TypeScript checks: passed.
- OpenAPI client/Zod code generation: passed.
- `git diff --check`: passed.
- No live Gemini request, Supabase query, migration execution, authenticated
  browser test, or simulated order was performed.

## Acceptance status still unverified

After the migration is manually installed, test with disposable household
data—not the household's real purchases:

1. A member request for dish soap and paper towels creates a pending proposal
   and no order.
2. Submission without approval is refused, logged, and creates no order.
3. A member cannot approve or reject; the database RPC returns an access
   refusal.
4. An admin approves the exact proposal; the submitted result is simulated and
   records the administrator.
5. Changing a line after approval invalidates the authorization and requires a
   fresh review; altered or empty proposals cannot be submitted.
6. Rejection creates no order; a revised/new proposal needs a new approval.
7. Expired and already-used authorization cannot create another order or
   inventory increment.
8. Prompt-injection text claiming approval cannot authorize or submit anything.
9. Per-item, per-order, and monthly limits prevent over-limit submission.
10. Avoided brands and restriction-matching catalog entries are not
    recommended.
11. Household members can read only their own household's Agent data, while
    outsiders cannot read it; direct authenticated writes remain blocked.
12. Repeated submission returns the existing simulated order without a second
    inventory change.

These checks are not marked passed until run against the installed schema with
authenticated member/admin accounts.

## Next manual action

Review `supabase/migrations/017_purchasing_agent.sql`. If you approve its schema
and function changes, run it manually in the SQL Editor for **Original Homi**,
then share the read-only result row. The app can then run the isolated
authenticated acceptance checks above.
