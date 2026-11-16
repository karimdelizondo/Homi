# M3 household proposals, CAD estimates, and simulated history

**Status:** The application code and development migration are installed. The
owner's Supabase SQL Editor result on 2026-11-16 returned `true` for all seven
installation and security checks below. Authenticated proposal/approval,
expense-allocation, and simulated-history acceptance testing is still pending.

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
authenticated RPC grants. They do not verify real signed-in API workflows,
split values, or duplicate behavior.

## Acceptance checks still required

- Apply the development migration and verify all seven results are true.
- Create a disposable proposal from a listing and confirm it appears to the
  other household members after refresh.
- Retry proposal creation with the same request key and verify it creates only
  one proposal.
- Confirm a non-admin cannot approve, reject, or record a simulated purchase;
  an admin can approve/reject and only one decision is accepted.
- Confirm a CAD total of $24.00 is split as $6.00 among four members, and an
  uneven-cent total is allocated so all shares sum exactly to the total.
- Record one approved simulation, retry it, and confirm history contains one
  receipt only. Confirm no retailer, payment, or inventory mutation occurred.
- Confirm household outsiders cannot read proposals or allocations.

The deferred M1 invitation-expiry and five-member-capacity tests remain
outstanding as documented in `docs/M1_ACCEPTANCE_RESULTS.md`.
