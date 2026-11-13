# M1 acceptance evidence

Updated: 2026-11-13

**Status: requested outsider security checks passed; overall M1 acceptance
remains open for unchecked cases.** M2 is conditionally authorized only after
all M1 acceptance criteria pass. Real purchasing and payments remain disabled.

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

### Still unverified

The manual result above does not automatically complete the full checklist in
`docs/SETUP.md`. Invitation reuse/expiry/admin restrictions and capacity races,
full create/edit/flag/consume/delete behavior, invalid inputs, stale edit
conflicts and consume idempotency still need recorded evidence. Retained deletion
history, direct-write restrictions, signed-in navigation and visible cache
clearing are now verified. Runtime cleanup investigation evidence is in
`docs/M1_RUNTIME_CLEANUP_FIX.md`.

## Commerce and M2

Confirmed `DISABLE_LIVE_PURCHASING=true` in runtime configuration; backend
`livePurchasingEnabled` remains hardcoded false. No payment or checkout service
was enabled or called.

The owner conditionally authorized proceeding to M2 **after M1 acceptance**.
Gemini is the selected provider, but the recorded decisions still say the exact
model is TBD and budget/quota verification is unresolved. No model, paid quota,
or credentials have been assumed. M2 has not started.
