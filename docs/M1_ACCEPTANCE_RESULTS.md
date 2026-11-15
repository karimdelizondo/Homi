# M1 acceptance evidence

Updated: 2026-11-13

**Status: core M1 acceptance tests passed; invitation expiry and the five-member
capacity checks are explicitly deferred by the owner and remain untested.**
The owner has chosen to proceed with M2 despite those documented limitations.
They are not represented as passed tests. Real purchasing and payments remain
disabled.

## User-performed manual test — passed

The owner reported the following test in separate authenticated accounts:

1. In James's account, toilet paper quantity was reduced from **12 to 4 rolls**.
2. After refresh and sign-in to Karim's separate account, quantity remained
   **4 rolls** in the shared household.
3. Overview displayed **one low-stock item**.
4. Activity attributed the **8-roll reduction** to James.

This is **user-reported manual evidence**, not an automated agent test.
It verifies persistence across refresh/sign-in, shared household visibility,
actor-attributed adjustment history, and threshold-based low-stock detection
for this scenario. It does not establish outsider denial, full CRUD coverage,
concurrency safety, or invitation restrictions.

## Agent-performed live access tests — 20 passed

Command:

```sh
node scripts/src/check-m1-anonymous-security.mjs <observed-household-uuid>
```

Used a household UUID observed in earlier application request logs. At the time
of this anonymous-only run, its mapping to **The Kensington Crib** had not been
verified. The later authenticated run below resolved the target by exact name.
Anonymous rejection alone does not prove access controls for an existing target.

| Principal / route | Tests | Actual result |
| --- | ---: | --- |
| No bearer: members, summary, inventory, activity GET | 4 | All HTTP 401 |
| Invalid bearer: same GET routes | 4 | All HTTP 401 |
| No bearer: inventory create, edit, delete, consume | 4 | All HTTP 401 |
| Invalid bearer: inventory create, edit, delete, consume | 4 | All HTTP 401 |
| Supabase anonymous SELECT: households, household_members, inventory_items, inventory_events | 4 | All HTTP 401, PostgreSQL permission code `42501` |

Mutation probes used a newly generated, synthetic item UUID for
edit/delete/consume. No existing inventory item was targeted or changed.
Create used a valid test payload and was denied. No records or secrets were
printed by the test script.

**Interpretation:** the API rejects missing/invalid authentication, and anonymous
Data API table access is denied. Anonymous table privilege denial is **not**
proof of authenticated non-member RLS filtering.

## Source review — intended controls, not deployed-policy proof

- API validates sessions using Supabase `auth.getUser`, not JWT decoding.
- API household reads check membership; writes call transactional,
  membership-checking RPCs using the caller's bearer session.
- Prepared migration enables RLS and restricts SELECT to household members.
- Prepared migration revokes direct table writes and restricts RPC execution
  to authenticated callers; inventory RPCs check membership before accessing
  inventory.

These observations describe repository code. They do not prove the running
Supabase schema matches the migration or that there are no other deployed
policies/grants.

## Historical authenticated attempts — member sign-in blocker

After the owner supplied credentials securely, the agent ran
`node scripts/src/check-m1-outsider-security.mjs` against the configured
development Supabase project:

| Test | Actual result |
| --- | --- |
| Member password sign-in | HTTP 400 on initial attempt and one diagnostic retry; no verified member session obtained |
| Outsider password sign-in | HTTP 200; separate account with confirmed email |
| Outsider test session local sign-out | HTTP 204 |
| Target resolution, positive member control, outsider API/RLS/write-denial probes | **Not run**, because member sign-in failed |

After the owner replaced the member credentials securely, the agent retried the
same test. Member sign-in again returned HTTP 400; outsider verified sign-in
again returned HTTP 200 and local sign-out returned HTTP 204. The run stopped
before target resolution or any household mutation. Further automated login
retries were paused rather than repeatedly requesting replacement credentials.

No household queries, fixture creation, inventory changes, verification bypass,
schema changes, password resets, or privileged authentication were performed
in this authenticated test attempt. The HTTP 400 cause was not conclusively
classified; it must not be described as a confirmed password or verification
problem. At that point, corrected member credentials were needed to continue.
This blocker was subsequently resolved in the successful run below.
Latest redacted machine-readable results: `docs/M1_SECURITY_RESULTS.json`.

The reusable test script creates a uniquely named temporary item only after
both test sessions and membership are established. It tests API and direct
Data API reads, direct RPC/table writes using the real fixture UUID, and member
before/after comparisons; it deletes only its own fixture and retains the audit
history. This paragraph described the plan during the blocker; actual passing
results from its subsequent execution are recorded below.

## Authenticated security verification — passed after corrected password

The owner identified an incorrect member test password and replaced it
securely. The full test subsequently completed with **33 passing recorded
outcomes** using real, distinct, email-confirmed accounts. The machine-readable
report now contains the successful run, not the superseded login blocker.

Command: `node scripts/src/check-m1-outsider-security.mjs`.

| Check | Actual result |
| --- | --- |
| Both password sign-ins | HTTP 200; confirmed email for each account |
| Target identity and membership | Member resolved exact name **The Kensington Crib**; member present and outsider absent in target membership |
| Outsider household list | HTTP 200; target absent |
| Member inventory positive control | Existing stock readable; uniquely named fixture created with HTTP 201 |
| Outsider API summary/inventory/members/activity | Each HTTP 403 |
| Direct authenticated Supabase households/members/items/events SELECT | Member saw target rows in each table; outsider received HTTP 200 with `[]` in each |
| Outsider API inventory create/update/consume/delete | Each HTTP 403; real fixture UUID and valid inputs used |
| Outsider invitation creation | HTTP 403 |
| Outsider direct create/update/consume/delete RPCs | Each HTTP 403, PostgreSQL `42501` |
| Outsider direct inventory INSERT/UPDATE/DELETE | Each HTTP 403, PostgreSQL `42501` |
| Member direct inventory INSERT/UPDATE/DELETE bypass attempts | Each HTTP 403, PostgreSQL `42501`; legitimate writes must use RPCs |
| Before/after integrity | Fixture unchanged including version; every pre-existing inventory record matched the baseline |
| Fixture cleanup | Member DELETE HTTP 204; deletion history retained |
| Purchasing guards | Backend `livePurchasingEnabled=false`; runtime disable flag `true` |
| Test session cleanup | Both local sign-outs HTTP 204 |

- [x] Member resolved existing target by exact name and UUID.
- [x] Member positive control read the actual household's inventory.
- [x] Independent outsider was not a member of the target.
- [x] Outsider application API reads returned 403 without target data.
- [x] Direct Supabase Data API reads filtered out target records for the
      authenticated outsider, with successful member controls.
- [x] Outsider inventory mutations were rejected by authorization through both
      API and direct RPC entry points.
- [x] Direct table writes could not bypass RPC permissions for either tested role.
- [x] Before/after comparison showed no unauthorized changes.

This empirically confirms the requested protections for the tested accounts,
target household and entry points. It is not a privileged audit of every
deployed grant/policy or a claim of exhaustive security.

Only the uniquely named test fixture was created and removed. Its creation and
deletion audit records intentionally remain; no existing household stock,
membership, RLS policy, schema, password, or payment setting was changed.

Use disposable verified accounts; never put passwords/tokens in documentation or
chat. Do not bypass verification, change RLS, or use a service-role client to
simulate the outsider.

## Other M1 acceptance gates

### Creation retry protection — live tests passed

The owner applied the development migration; both verification values were
`true`. The create API contract now requires a UUID request key. Both creation UI
paths (custom-item dialog and suggested essentials) retain their key across
failed retries of the same action and clear it on success. Changing the
submitted payload starts a different action. Keys are retained in component
memory, not across a page reload; replaying a captured HTTP request retains
its original key. Independently creating two same-named items is not treated
as the same action.

`003_m1_creation_idempotency.sql` adds a keyed RPC using the existing event
uniqueness constraint and the same actor/key transaction lock as consumption.
It validates payload equality on replay and returns the recorded original
snapshot. The legacy unkeyed RPC loses client execution privileges so it cannot
bypass protection. Installation changes function definitions and execution
grants, not existing household, membership, inventory or audit rows.

Executed `scripts/src/verify-m1-creation-retries.mjs` against the isolated
development test household. Three simultaneous HTTP creates returned one item
ID; later retries and direct RPC returned the original item; same-key/different-
payload and missing-key requests were rejected; the legacy unkeyed RPC was
denied; a create key could not be reused for consumption; and exactly one
inventory row and creation event existed. After deleting the fixture, replay
did not recreate it. All listed checks passed. No real household inventory was
touched. Detailed results: `M1_CREATION_RETRY_RESULTS.json`.

Full workspace typecheck and API/Homi workflow restart passed. Signed-in
browser retry UI was not separately exercised; server-side concurrent and
cross-RPC retries were.

### Invitation and membership capacity — blocked on distinct test accounts

Reuse/replay rejection and successful admin invitation issuance/member
redemption already passed in the isolated test household. For the remaining
five-member limit test, supplied secrets resolved to only **three distinct,
verified user identities**. The isolated capacity script stopped before
creating a fixture or changing memberships. There is no sixth account for the
join-at-capacity attempt, nor enough accounts to populate a fresh household
to five members. Expiry remains untested pending an isolated expired-invite
fixture. No Kensington records were modified.

### Explicit conflict response — live acceptance passed

After the owner reported successful installation of the conflict-response
migration, `node scripts/src/verify-m1-conflict-fix.mjs` tested the actual
application API and direct Supabase RPC. Evidence is recorded in
`M1_CONFLICT_FIX_RESULTS.json`.

- Three rounds of simultaneous edits by two distinct household accounts each
  returned exactly one 200 and one 409, with one version increment.
- Losing API edits returned in 582, 246 and 249 ms, instead of timing out.
- Three subsequent direct stale RPC requests returned 409 / `PT409` in
  118, 137 and 125 ms.
- Fresh member reads matched each winning edit. Exactly one creation and
  three update events existed; their deltas reconciled to final quantity.
  All actors belonged to the two test accounts.
- The disposable inventory fixture was deleted successfully. Only the
  previously created isolated test household was targeted; no real household
  record was changed. Test sessions were signed out locally.

The before/after evidence confirms that using a retryable serialization error
for a permanent stale-version rejection caused the observed request-path
problem in this deployment. Returning an explicit application conflict fixes
the tested timeout while retaining lost-update protection. The precise upstream
component responsible for repeated execution is not established by the CSV.
The intentional version rejection was correct; failure to return promptly was
the defect. This closes the tested concurrent-edit acceptance case, not all M1.

Creation idempotency and isolated invitation expiry/capacity verification remain
open. Prior failures below are retained as historical evidence, not the current
concurrency status. No new browser pass was needed for this API/SQL correction;
previous browser results remain unchanged. M2 and purchasing remain disabled.

### Fresh PostgreSQL logs correlated — pending targeted correction

The uploaded CSV contains UTC `date` values with `Z`, removing the UI timezone
ambiguity. Its 04:07–04:08 UTC timestamps match the test on November 15;
Edmonton time was November 14 at 21:07–21:08. The reported 22:07 display
corresponds to UTC−06, not Edmonton's UTC−07 on that date.

- `22023` at 04:07:48.655 falls inside the intentional redeemed-token replay
  request (04:07:48.443–48.732): expected rejection, not an invite defect.
- First `40001` at 04:07:49.569 follows the successful edit. There are 28
  `Concurrent edit` entries through 04:08:20.677, mostly about one second
  apart, despite only two stale requests being sent by the reproduction.
  They continue after the first client's 15-second timeout.
- Two `P0002` entries at 04:08:20.778 coincide with deletion of the isolated
  fixture (04:08:20.320–20.828). This is consistent with still-running attempts
  reaching an already deleted item, not evidence of deletion of real stock.
  The export lacks request/PID context, so exact per-request attribution
  remains unproven.

Version protection itself worked: one update event, quantity 7, version 2.
The failure is response/retry behavior: a permanent stale-version mismatch
uses the transient serialization-failure SQLSTATE `40001`, with repeated
database execution instead of a prompt conflict response. The exact retrying
server component is not identified by this export. The direct single-request
reproduction and repeated logs support an upstream retry mechanism, not a
React retry or a second simultaneous writer being necessary.

Prepared `002_m1_conflict_response.sql` to replace only that error code with
PostgREST's explicit `PT409`, preserving the deployed function's checks,
locking, data writes, privileges and audit behavior. API mapping accepts both
codes during transition. The SQL has NOT been executed by the agent.
This is a targeted correction awaiting before/after verification, not a claim
that the timeout is resolved. Creation idempotency, expiry and capacity remain
open, and M2 remains blocked.

Local verification: API typecheck passed; the real error-mapping module was
executed in isolation and correctly mapped PT409/40001 to 409, 42501 to 403,
P0002 to 404, unknown errors to safe 502, and null to success. API workflow
rebuilt and started cleanly. These checks do not verify the unapplied SQL
change or close the live concurrency acceptance gate.

### Fresh isolated reproduction — 2026-11-15 04:07–04:09 UTC

Evidence: `M1_ISOLATED_REPRO_RESULTS.json`; reproducible script:
`scripts/src/reproduce-m1-isolated.mjs`.

Only a newly created test household was targeted. No existing household,
membership or inventory was queried or mutated by this reproduction.
Both disposable inventory items were deleted. The isolated household,
its two test memberships, redeemed invitation and audit history remain:
the application has no household deletion endpoint. Cleanup must target
only this test household, never real household records.

- Admin issued an invitation (201), member redeemed it (200), and a third
  account's replay of the same token was rejected (400). These close the
  admin-issuance and redeemed-token replay cases for this isolated scenario.
- Sending the identical item-create payload twice produced two distinct
  items (both 201): the missing creation retry protection is now reproduced,
  not merely inferred from source. No creation fix is deployed yet.
- Two edits of the same fixture/version: one returned 200 in 257 ms;
  the competing request timed out at 15 seconds.
- A subsequent, **non-concurrent**, stale-version request sent directly to
  Supabase RPC also timed out at 15 seconds. Thus simultaneous application
  requests are not necessary to reproduce the symptom. It is associated
  with the stale-version rejection path; the exact infrastructure/database
  cause remains unconfirmed.
- API logs corroborated a successful PATCH and an aborted PATCH. A separate
  rate-limiter proxy-header warning was observed; it cannot explain the direct
  Supabase RPC timeout and has not been treated as its root cause.

Database log access is not available through the publishable client. The
owner must capture fresh PostgreSQL/API logs for the stated UTC interval
before they expire. No speculative schema/security changes were applied.
Expiry and capacity tests remain unexecuted. M1 remains open; M2 and commerce
remain disabled.

### Owner-supplied read-only diagnostics — 2026-11-15

Export captured at 01:52:21 UTC confirms the deployed update RPC locks the
item row and raises SQLSTATE `40001` when its version differs. This is the
standard serialization-failure code, not a dedicated application conflict
code. Whether the deployed request infrastructure retries it is still a
hypothesis, not an established cause of the timeout.

No active/waiting sessions were present at the later diagnostic snapshot.
That does not rule out blocking during the original requests. The two-minute
statement timeout belongs to the SQL Editor session and cannot be attributed
to PostgREST sessions.

The deployed create RPC has no idempotency parameter or duplicate-request
lookup. The event table already has uniqueness on `(actor_id,idempotency_key)`.
A complete creation fix must add a transactionally enforced request key and
payload matching, and carry a stable key through API validation and UI retries;
changing only the UI cannot protect direct RPC calls. No fix has been deployed.

Next diagnostic evidence needed: PostgreSQL/PostgREST errors around the initial
2026-11-13 22:46–22:48 UTC conflict run, especially `40001`, `Concurrent edit`,
lock waits and statement timeouts. Invitation fixtures remain isolated-only;
no real Kensington membership or inventory may be changed. M1 remains open.

### Additional M1 integrity verification — 2026-11-13

The owner confirmed that the migration, all six tables, registration/authentication,
and multiple roommate joins were previously completed. Preserve that owner-reported
evidence alongside the 33 security outcomes above; it is not a newly repeated test.
Work remains exclusively M1, with real purchasing/payments disabled.

Commands: `node scripts/src/check-m1-integrity.mjs` and the targeted
`--concurrency-only` rerun. Redacted evidence is in `M1_INTEGRITY_RESULTS.json`
and `M1_CONCURRENCY_RESULTS.json`. No application or database security code changed.
The initial run recorded 29 passing outcomes, one failed concurrency check,
one blocked invitation group and one source-review retry gap. Targeted reruns
are diagnostic evidence, not additional independent acceptance successes.

- Verified three distinct supplied accounts: target admin, ordinary member, and
  outsider. The target currently has three members.
- Member and outsider invitation creation were denied through both application
  API and direct RPC (403). Direct membership insert/update/delete, including
  self-promotion attempts, were denied for both accounts (403 / 42501).
- Nine malformed inventory updates and six invalid consumption requests were
  rejected with 400, covering negative/excessive/null/string quantities,
  precision, blank name/unit, invalid category, negative threshold, zero and
  excessive consumption.
- Three simultaneous consumes with the same key plus a later retry produced
  exactly one decrement and one accurately attributed activity event.
  Reusing that key with a different amount returned 400.
- Two distinct requests to consume all remaining stock produced one success
  and one 400; quantity remained zero, not negative.
- Fresh member/admin reads agreed. The fixture's four pre-deletion events
  reconciled to its final quantity and matched the expected actor/item.
- Deletion retained history and left all original inventory and membership
  unchanged. Both runs removed their own uniquely named fixtures.

**Concurrent edit acceptance remains failed/unresolved:** in each run, one
edit succeeded, while the competing request did not return within the client
deadline (20 seconds initially, 60 seconds on the targeted rerun).
The initial API logs confirm one 200 and one aborted request, not the expected
409. Audit reconciliation showed one successful update, but that does not
establish correct conflict-response behavior. Root cause is not yet established.
A final targeted run with `--concurrency-only --direct-conflict` called Supabase
RPC directly, bypassing Homi's API. That run also timed out at 60 seconds;
see `M1_DIRECT_CONFLICT_RESULTS.json`. This localizes the symptom to the
Supabase request path or database, rather than exclusively Homi's Express
response handling. It does not establish which layer is responsible.
Further identical retries were stopped. Supabase database/PostgREST logs or
controlled SQL diagnostics are needed before choosing a fix.

**Create retry gap (source review):** creation has no idempotency key, unlike
consumption. Safe repeated delivery of item creation is therefore not established.
No duplicate-create experiment was performed. Do not describe all mutation
retries as verified merely because consumption retries passed.

**Invitation blockers:** administrator positive issuance, redeemed-token replay,
actual expiry, and five-member capacity/races still need controlled fixtures.
Only three distinct test principals were established; no known expired or
redeemed token or privileged fixture-management connection is available.
No real household memberships, active invitations, schema, grants or RLS were
changed to manufacture these conditions. Source review of expiry/capacity checks
does not substitute for live results.

Prior browser refresh/navigation results remain valid and were not repeated;
this run verified fresh HTTP reads, not another browser pass.
M1 is not accepted and M2 must not start.

### Authenticated navigation and account switching — passed

A real-browser pass used the normal UI and the verified test accounts:

- Member entered The Kensington Crib and navigated Overview → Shelf → Activity
  → Household for three cycles. Each route was also refreshed once.
- Opened and cancelled the toilet-paper Edit dialog without saving; quantity
  remained 4 rolls.
- Member sign-out redirected all four protected routes to sign-in.
- Outsider sign-in, in both a separate browser context and the former member's
  context, showed onboarding with no target household or shelf data.
- Outsider sign-out cleared the Supabase session; protected routes again
  redirected to sign-in. No household data remained visible after switching.
- Zero console warnings/errors or pageerrors were observed. No error-boundary
  fallback or `destroy is not a function` appeared.

This closes the authenticated navigation blocker recorded during the cleanup
repair. The browser pass made no household/invite/stock writes. Cache isolation
was verified by visible UI and storage state, not by inspecting internal React
Query objects. The API/Data API tests above independently verified database
access. The browser tester used a restricted-permission temporary credential
transfer file and confirmed its deletion; no credential values were included
in reports or screenshots.

### Owner-deferred limitations

The owner explicitly deferred invitation expiration and five-member household
capacity verification. They remain untested and are not acceptance passes.
Invitation issuance, member redemption, redeemed-token replay rejection, and
non-admin denial have separate recorded results above. Core inventory CRUD,
invalid-input, idempotency, concurrency, shared persistence, outsider security
and runtime cleanup results are recorded in their respective sections.

## Commerce and M2

Confirmed `DISABLE_LIVE_PURCHASING=true` in runtime configuration; backend
`livePurchasingEnabled` remains hardcoded false. No payment or checkout service
was enabled or called.

The owner subsequently requested proceeding to M2 while explicitly deferring
invitation expiry and five-member capacity checks. These remain limitations,
not passed tests. This decision supersedes the earlier conditional M2 gate.
Real purchases and payments remain disabled.
