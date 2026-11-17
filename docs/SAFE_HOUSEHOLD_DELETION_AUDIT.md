# Safe household deletion

## Live database findings

The read-only development catalog export found these household-owned tables:

- M1: `household_members`, `household_invites`, `inventory_items`, and
  `inventory_events`
- M3: `purchase_proposals`, `purchase_approvals`, `expense_allocations`, and
  `mock_orders`
- M4: `notifications`

The first four M1 tables do not cascade from `households`; purchase and
notification rows have cascade relationships. Purchase approvals, allocations,
and simulated orders also reference their proposal. The export showed RLS
enabled on `households` and every dependent table. The notification read policy
limits access to its recipient while they remain a household member.
The four unique household notification triggers fire on inventory updates,
proposal inserts/decisions, or simulated-order inserts; none fires on deletion.

Profiles, Supabase users, and the M2/M3 project-wide AI and SerpApi usage
counters are not household-owned and are intentionally preserved.

The live database also contained `public.homi_delete_household(uuid)`, a
privileged owner/admin function missing from the checked-in migration history.
Its fail-closed guard would reject the current M3/M4 relationships before its
delete statements. It was not called. At the time of this audit, the local
notification migration file was empty, so the live catalog export—not that
file—was used to establish the deletion scope. The original notification SQL
has since been restored from Git history without changing its contents. The old
function also mentions optional `agent_runs` and
`restock_requests` tables. The replacement migration stops if either still
exists, because their scope was not present in the live catalog export.

## Implementation prepared

`supabase/migrations/009_safe_household_deletion.sql` replaces the existing
function after a schema preflight. The preflight stops if an audited table or
RLS setting is missing, or if an unreviewed household dependency appears. The
function rechecks the dependency scope, authorizes the owner or an
administrator, verifies purchase rows do not cross household boundaries, and
deletes only rows tied to the selected household in one RPC transaction. It
does not alter RLS policies or delete user profiles, accounts, or global usage
counters. It also fails closed if the old optional M2 tables still exist.

The authenticated API returns success only after the RPC succeeds. Homi exposes
the destructive action only to owners/admins, identifies the household and data
to be removed, requires typing its name, and shows pending/error/success
states. After server success it removes stale household queries, refreshes the
list, selects another household, or clears selection and opens onboarding when
none remain.

## Verification and limits

- Workspace type checks passed.
- API server tests passed: 21 tests, including authorization/error mapping,
  requested-household targeting, and static checks for the reviewed SQL scope.
- Household selection tests passed: 3 tests for fallback selection and the
  empty-list case.
- An unauthenticated request to the new API route returned `401` before any
  database call.
- The user confirmed that deleting their test household succeeded. The API
  returned `204`, the household list refreshed, and requests for the remaining
  household pages succeeded.
- `git diff --check` passed.
- Unit tests use mocked RPC responses and inspect the migration text. The
  successful test-household operation is user-verified; the agent did not
  execute a deletion.
- Live outsider/member authorization and rollback after an induced database
  failure remain unverified. The implementation is designed to fail closed,
  but those cases are not claimed as passed tests.
