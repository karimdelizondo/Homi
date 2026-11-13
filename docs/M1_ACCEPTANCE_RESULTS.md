# M1 acceptance evidence

Updated: 2026-11-13

**Status: partially verified; M1 not accepted.** M2 is conditionally authorized
only after all M1 acceptance criteria pass. Real purchasing and payments remain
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

Used a household UUID observed in earlier application request logs. Its mapping
to **The Kensington Crib** has not yet been verified with an authorized member
session. Anonymous rejection is independent of whether the supplied ID exists;
these tests do not prove access controls for a known existing target.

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

## Authenticated security attempt — blocked on member sign-in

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
problem. Correct working member test credentials are needed to continue.
Redacted machine-readable results: `docs/M1_SECURITY_RESULTS.json`.

The reusable test script creates a uniquely named temporary item only after
both test sessions and membership are established. It tests API and direct
Data API reads, direct RPC/table writes using the real fixture UUID, and member
before/after comparisons; it deletes only its own fixture and retains the audit
history. **Those planned checks are not passed results.**

Required before reporting the owner's four security requests as satisfied:

- [ ] Member session resolves the existing target by exact name and UUID.
- [ ] Positive control: member can read that home's inventory.
- [ ] Independent signed-in outsider is absent from target membership.
- [ ] Outsider application API reads return 403 without target data.
- [ ] Outsider direct Data API household/member/item/event queries return no
      target rows, while the member positive control sees them.
- [ ] Outsider inventory create/update/consume/delete RPC/API attempts are
      rejected by authorization, not merely malformed-input or missing-item
      checks.
- [ ] Direct outsider table writes cannot bypass RPC authorization.
- [ ] Member before/after comparison confirms no unauthorized inventory changes.

Use disposable verified accounts; never put passwords/tokens in documentation or
chat. Do not bypass verification, change RLS, or use a service-role client to
simulate the outsider.

## Other M1 acceptance gates

The manual result above does not automatically complete the full checklist in
`docs/SETUP.md`. Invitation reuse/expiry/admin restrictions and capacity races,
full create/edit/flag/consume/delete behavior, invalid inputs, stale edit
conflicts, consume idempotency, retained deletion history, and private-cache
clearing still need recorded evidence. Runtime cleanup regression evidence is
in `docs/M1_RUNTIME_CLEANUP_FIX.md`; authenticated navigation acceptance there
also remains open.

## Commerce and M2

Confirmed `DISABLE_LIVE_PURCHASING=true` in runtime configuration; backend
`livePurchasingEnabled` remains hardcoded false. No payment or checkout service
was enabled or called.

The owner conditionally authorized proceeding to M2 **after M1 acceptance**.
Gemini is the selected provider, but the recorded decisions still say the exact
model is TBD and budget/quota verification is unresolved. No model, paid quota,
or credentials have been assumed. M2 has not started.
