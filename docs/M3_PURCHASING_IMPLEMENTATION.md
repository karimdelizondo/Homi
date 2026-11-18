# M3 household proposals, CAD estimates, and simulated history

**Status:** The application code and development migration are installed. The
owner's Supabase SQL Editor result on 2026-11-16 returned `true` for all seven
installation and database-permission checks below. The owner has manually
verified proposal creation, administrator approval, accurate CAD splitting for
four roommates, and simulated purchase history. Application-level authorization
and duplicate-prevention checks remain unverified.

## What the workflow does

1. A household member opens a product listing from Shelf and proposes a
   household CAD estimate. Homi prefills an estimate from a provider price only
   when the listing explicitly identifies CAD. The provider listing is still
   not a confirmed Calgary checkout price, stock, tax, or delivery quote.
   Otherwise, the member enters a clearly labeled household estimate in CAD.
2. The proposal is saved for the household. Only the household administrator
   can approve or reject it, following the project's approved default.
3. On approval, the database calculates equal shares in integer cents using
   the household membership at decision time. Any leftover cents are assigned
   in member join order, with user ID as a deterministic tie-breaker. The
   allocation sum equals the proposal estimate exactly.
4. An administrator can record an approved proposal as a simulated purchase.
   Homi creates a unique simulated receipt and history row. Repeating the
   action returns the existing row rather than creating a duplicate.

## Safety and boundaries

- Supabase remains the only data service used by this workflow; no new paid
  provider or API credential is required.
- This M3 simulation remains unchanged. The separately scoped M4 Stripe Test
  Mode contribution demonstration is documented in
  `docs/M4_STRIPE_TEST_CONTRIBUTIONS.md`; it does not fund or complete these
  simulated purchases.
- New tables enable RLS and allow household members to read only their
  household's proposals, allocations, approvals, and mock orders. Client-side
  table writes are not granted; writes go through membership-checked
  `SECURITY DEFINER` RPCs.
- Proposal and mock-order creation are idempotent. Decisions lock the proposal
  row and only apply once. A simulated receipt is unique per proposal.
- The mock workflow does not call SerpApi, Gemini, a retailer, Stripe, or
  Crossmint. It does not charge, order, transfer funds, claim delivery, or
  adjust inventory.
- Saved product links must use HTTPS. They remain untrusted external links and
  open in a separate tab with opener access disabled.

## Development database setup

Review and apply `supabase/migrations/007_m3_mock_purchasing.sql` in the
**development** Supabase SQL Editor. The migration creates only the M3 tables,
read policies, grants, and checked RPCs. It does not edit existing household,
inventory, or activity rows. Its final read-only query reports:

- `proposal_table_installed`
- `exact_split_table_installed`
- `simulated_history_installed`
- `all_purchase_tables_rls_enabled`
- `direct_purchase_table_writes_blocked`
- `authenticated_decision_rpc_enabled`
- `mock_only_order_rpc_enabled`

Do not treat an applied migration as an end-to-end acceptance test. Test with
disposable development household data, and do not publish or run live commerce.

### Applied migration results — 2026-11-16

The attached Supabase result row reported:

| Check | Result |
|---|---|
| `proposal_table_installed` | `true` |
| `exact_split_table_installed` | `true` |
| `simulated_history_installed` | `true` |
| `all_purchase_tables_rls_enabled` | `true` |
| `direct_purchase_table_writes_blocked` | `true` |
| `authenticated_decision_rpc_enabled` | `true` |
| `mock_only_order_rpc_enabled` | `true` |

These confirm schema installation, RLS and direct-write restrictions, and the
authenticated RPC grants. By themselves they do not verify application-level
authorization or duplicate behavior. The user's manual workflow results are
recorded separately below.

## User-verified workflow — 2026-11-16

The owner manually reported that they:

- Created purchase proposals.
- Approved proposals as the household administrator.
- Verified accurate CAD expense splitting among four roommates.
- Recorded simulated purchases and saw them in purchase history.
- Confirmed that no real payments or retailer orders were made.

This is user-reported verification. No additional tests were run for this
documentation update.

## Acceptance checks still required

- The 2026-11-16 offline suite passed 16 tests, including expense-split
  integrity and saved product-search filtering/localization cases. These tests
  do not exercise authenticated Supabase roles or duplicate requests.
- Verify proposal visibility to other household members after refresh.
- Verify duplicate proposal retries do not create extra proposals.
- Verify non-admins cannot approve, reject, or record simulated purchases.
- Verify proposal decision retry behavior and duplicate simulated-order retries.
- Verify outsiders cannot read household proposals or allocations.
- Verify inventory remains unchanged after a simulated purchase.
- These authenticated security and idempotency checks remain unverified; the
  passing offline suite is not evidence that they passed.

The deferred M1 invitation-expiry and five-member-capacity tests remain
outstanding as documented in `docs/M1_ACCEPTANCE_RESULTS.md`.
