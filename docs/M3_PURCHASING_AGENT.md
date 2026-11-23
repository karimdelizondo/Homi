# M3 Purchasing Agent

## Current status

The Purchasing Agent interface and API implementation are in the Homi codebase.
The original SQL migration is at `supabase/migrations/017_purchasing_agent.sql`.
A user-provided read-only audit shows it was **partly installed** in the queried
Supabase project: all nine Agent tables and their RLS policies exist, and the
sample catalog contains 42 rows. The audit also found missing par-level and
expense-link columns, three sample-catalog metadata columns, helper functions,
and new inventory RPC overloads. The user confirmed that this audit came from
the Original Homi Supabase project.

Do not rerun migration 017: it creates tables without `IF NOT EXISTS` and will
stop on an existing table. An additive recovery script is prepared at
`supabase/manual/017_purchasing_agent_repair.sql`; it has not been run. The
feature remains unverified until that script is reviewed, manually installed,
and checked using authenticated test accounts.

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
- Product matching uses explicit household-item types, rejects related products,
  applies the CA$25 package cap, and ranks estimated normalized cost including
  sample tax and shipping before preferred-brand and size tiebreakers. Results are a sample catalog—not
  verified retailer offers. The AI explains server-ranked results and cannot
  choose a more expensive alternative over the first pick. The `never`
  substitution policy restricts results to preferred brands when configured;
  `ask` flags nonpreferred-brand choices for admin review.
- Monthly household limits are configurable by an administrator from CA$50 to
  CA$300 in CA$5 increments (default CA$300). The per-order limit is capped at
  CA$100 and cannot exceed the monthly limit. The per-item cap is fixed at
  CA$25. Limit changes are audited; authorized proposals exceeding the changed
  limit are invalidated and pending proposals are flagged.
- Shelf items have a configurable restock target (par level), defaulting to
  twice the low-stock threshold. The low-stock suggestion card uses actual
  shelf quantities, recent consumption when recorded, and the restock target.
  It creates a normal draft request only after the user clicks; it does not
  order automatically and still requires administrator authorization.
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
- Successful Agent submissions link the existing CAD expense allocations to
  the resulting simulated order in the same database transaction. The
  Purchases page shows the roommate splits and links back to the Agent order.
  No separate expense ledger or schema was added.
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

The migration is designed not to delete or alter current inventory quantities,
purchases, contributions, notifications, photos, profiles, or household
membership. It adds a `par_level` column and backfills only that new field from
each item's low-stock threshold; it also seeds illustrative sample catalog
data, adds an order link to existing expense allocations, and updates guarded
purchase RPCs. The read-only audit confirms the database is in a partial state,
so the original migration must not be rerun. The separate repair script adds
the missing sample-catalog metadata and Agent schema without dropping tables
or deleting household records; it still requires review before manual
installation in Original Homi.

## Checks actually run

- Purchasing Agent helper tests: **9 passed**. These cover input bounds,
  price/stock/type/preference filters, normalized price ranking, package-to-
  inventory units, monthly-limit validation, low-stock draft suppression and
  calculations, duplicate/malformed proposal lines, and the absence of
  authorization/payment tools.
- Existing simulated-purchase inventory tests: **3 passed**, including
  package-quantity behavior and duplicate inventory-increment protection.
- API server, Homi frontend, and shared API-library TypeScript checks: passed.
- OpenAPI client/Zod code generation: passed.
- `git diff --check`: passed.
- No live Gemini request, Supabase query, migration execution, authenticated
  browser test, proposal approval, expense link, or simulated order was
  performed.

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
9. CA$25 item, effective per-order, and monthly limits prevent over-limit
   approvals and submission; reducing limits flags or invalidates proposals
   without changing existing spend.
10. The cheapest compliant normalized-unit product is first; all alternatives
    are equal or more expensive, and wrong-type accessories are excluded.
11. Avoided brands and restriction-matching catalog entries are not
    recommended.
12. Household members can read only their own household's Agent data, while
    outsiders cannot read it; direct authenticated writes remain blocked.
13. Repeated submission returns the existing simulated order without a second
    inventory change.
14. Low-stock suggestions use the configured par level, skip pending/recently
    ordered items, and create a draft only after a click. The draft still needs
    the normal administrator authorization.
15. A successfully submitted Agent order links the existing CAD expense splits
    exactly once; refusals and unapproved proposals create no order expense.

These checks are not marked passed until run against the installed schema with
authenticated member/admin accounts.

## Next manual action

Review `supabase/manual/017_purchasing_agent_repair.sql` before installation
in Original Homi. Once approved and manually installed, run the isolated
authenticated acceptance checks above. The agent did not execute SQL or
change Supabase.
