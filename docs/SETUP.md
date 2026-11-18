# Homi M1 setup

## Important status

The agent has prepared code and SQL but **has not applied SQL to Supabase**, created accounts, or verified authenticated household isolation. A read-only check reached Supabase Auth, confirmed email login with email verification, and received `PGRST205` for the five queried Homi tables. That is not a complete privileged schema inspection.

M1 uses the supplied Supabase project. No Replit database or alternate auth provider is used.

## 1. Check configuration

In Replit Secrets, confirm `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` refer to the intended **development** Supabase project. The latter must be a publishable key or legacy anon key. Do not provide a service-role/secret key under that name.

`DISABLE_LIVE_PURCHASING=true` is a non-secret safety setting. M1 also hard-disables purchasing in backend code; setting the flag to false cannot enable checkout.

Supabase's publishable key and URL are browser-visible by design; RLS and restricted database grants provide authorization. Secrets are never logged by the Homi configuration check.

## 2. Review and apply the migration

1. Open the intended Supabase development project, not a production project.
2. In Supabase SQL Editor, inspect existing `public` tables/functions and policies. Check for name conflicts with `profiles`, `households`, `household_members`, `household_invites`, `inventory_items`, `inventory_events`, `homi_private`, and `homi_*` functions.
3. Review `supabase/migrations/001_homi_m1.sql` in this repository.
4. Run the file's **entire contents as one transaction** in SQL Editor with the project owner's privileges.
5. A name collision or any error must roll back the whole transaction. Do not remove collision checks or replace existing objects without review. Do not repeatedly apply a successful migration.
6. Confirm RLS is enabled and SELECT grants are household-scoped for the five readable tables; invites have no client read or write grants.

The SQL creates only M1 objects. It does not drop/alter existing app tables, enable purchases, install paid services, or modify `auth.users`. All functions fix their search path. Public RPCs validate `auth.uid()` and membership rather than trusting caller-supplied identity.

The publishable key cannot run DDL; this manual step is intentional least privilege. Do not add a service-role key just to bypass these controls.

## 3. Configure Supabase Auth

Enable email/password Auth (already enabled when checked). Keep email confirmation on unless the team explicitly changes its development policy.

In Supabase Authentication URL Configuration:
- Set the Site URL to the browser origin used for this app.
- Add the exact app root URL (including its base path and trailing slash) to the allowed redirects. The frontend uses that same URL for both email confirmation and password recovery, then shows the reset form when Supabase emits `PASSWORD_RECOVERY`.
- Use the **actual Replit Preview browser URL**, not localhost. Development and any later published domain need their own redirects.
- Do not add broad wildcard redirect URLs for production.

Use accounts the team controls. Do not publish real roommates' emails or passwords in fixtures. The read-only sample uses fictional display names only, not real accounts.

## 4. Start and check

The managed workflows are `artifacts/homi: web` and `artifacts/api-server: API Server`. Restart after changing secrets. Open Homi Preview.

```sh
node scripts/src/check-supabase.mjs
pnpm run typecheck
```

After migration, an unauthenticated direct table query may return permission denied rather than rows; that's expected. Do not loosen grants to make an anonymous probe read private data.

## 5. Manual M1 acceptance checklist — core passed; two tests deferred

Owner decision (2026-11-15): invitation expiry and five-member capacity checks
are untested and deferred, not passed. Continue with M2 under this documented
limitation. See `docs/M1_ACCEPTANCE_RESULTS.md`.

Recorded results and evidence limits: `docs/M1_ACCEPTANCE_RESULTS.md`.
The owner's two-account adjustment test passed; unchecked items below still
require their own evidence.
Authenticated outsider API/RLS/write-denial checks also passed against the
exact target household; see the evidence report for member positive controls.

Use separate browser profiles/private sessions for A, B, C (and D/E for capacity).

### Authentication and households
- [ ] A signs up, verifies email, signs in, and creates a home.
- [ ] A is admin. Default currency/split/approval are CAD/equal/admin.
- [ ] A creates one invite; B, C, D and E each sign up and join using the same link.
- [ ] All five members see the same household data; joining twice does not create another membership.
- [ ] A sixth person receives: "This household has reached its maximum of 5 members."
- [ ] An expired or administrator-revoked invitation is rejected.
- [ ] C has a different household and cannot see A/B's home through direct API **or Supabase Data API**, even with a known household/item UUID.
- [x] Verified non-member C cannot read The Kensington Crib via API or direct Supabase queries, including known target/item identifiers. C owning another home was not required or verified.
- [ ] B cannot generate or revoke invitations or promote themselves via API, direct table write, or RPC.
- [ ] Two simultaneous joins with one member slot remaining result in one success and one capacity rejection.

The reusable-invitation implementation is staged in
`supabase/migrations/011_reusable_household_invites.sql`. These checklist items
remain unverified until the migration is manually installed and the isolated
acceptance tests are run. Historical M1 results in
`docs/M1_ACCEPTANCE_RESULTS.md` remain unchanged.

### Inventory and concurrency
- [ ] A adds, edits, flags low, consumes, and deletes an item; visible results survive refresh.
- [x] B sees A's changes on refresh (owner manual test: 12 → 4 toilet paper rolls, retained after separate-account sign-in).
- [x] Adjustment history attributes the 8-roll reduction to the correct actor and Overview shows one low-stock item (owner manual test).
- [ ] Blank names, invalid categories, negative stock, over-consumption, and more than three decimals fail.
- [ ] Two edits from the same old version cannot silently overwrite each other.
- [ ] Repeating a consume request with the same key records exactly one decrement and one event.
- [ ] Reusing a key with a different item/quantity fails.
- [x] Deleting the temporary security test item preserved its deletion event.
- [x] Direct authenticated INSERT/UPDATE/DELETE were denied for both member and outsider; neither bypassed RPC rules.
- [x] Signing out or changing users cleared visible private data in real-browser same-context member → outsider checks; protected routes did not show the previous household.
- [ ] Network/database errors are explicit, never replaced with sample data or false save success.

### Demo and limits
- [ ] `/demo` is clearly fictional and read-only, never sends writes, and does not create a Supabase session.
- [ ] App works on phone and desktop; keyboard users can reach actions and form errors.
- [ ] No paid APIs, live purchases, test payments, or automatic stock predictions are implied.

Only after these pass can M1 be marked accepted. The screenshot browser cannot sign in, so it cannot verify private screens.

## Demo reset

The public sample endpoint is static and read-only; refresh restores its view. For authenticated demos, create a fresh isolated development household or delete inventory through the UI. Never reset with broad SQL deletion of user data or household membership.

## Publishing

Publishing is not approved yet. Supabase migrations are external and are **not** applied by Replit Publish. Before any publication, complete M1 isolation checks, configure the exact public Auth redirect URLs, review logs and environment settings, and get separate approval.

## M4 Stripe Test Mode contributions

This optional demonstration is separate from simulated purchase history. It uses
Stripe-hosted Test Mode Checkout for a member's saved CAD allocation only. The
webhook, not the return page, is the source of payment status. It does not pool
funds, place an order, transfer money, or change inventory. Setup and verification
instructions are in `docs/M4_STRIPE_TEST_CONTRIBUTIONS.md`.

**Do not add these credentials to Shared or Production Secrets.** First apply the
reviewed migration to Homi Development and use development-only secrets. The
Supabase server key is highly privileged and must never be added to the browser
app or shared project environment.
