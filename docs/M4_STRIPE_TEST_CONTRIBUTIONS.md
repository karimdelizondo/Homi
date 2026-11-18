# M4 — Stripe Test Mode contributions

## Scope and current status

This feature lets an authenticated roommate open Stripe-hosted Checkout for
their already-saved CAD share of an approved Homi proposal. Only Stripe
**Test Mode** keys are accepted. A signed Stripe webhook updates the test status;
the browser's success/cancel return URL never marks a contribution paid.

This does not pool or transfer funds, place a retailer order, change inventory,
or enable live Stripe, Crossmint, or any other real payment flow. The application
continues to keep its existing simulated-purchase workflow.

**Implementation is prepared; the database migration and live test-mode flow are
not yet verified.** No SQL has been run by Replit Agent, no Checkout session has
been created, and no payment credential has been added to the app environment.
The app currently keeps existing Purchases pages usable when this migration is
not installed and shows a setup notice instead of exposing contribution buttons.

## Data and security design

- `supabase/migrations/014_m4_stripe_test_contributions.sql` adds a
  household-readable contribution status table and private session/event tables.
- Only household members can read a proposal's contribution summaries. The
  Checkout URL and Stripe session ID are held in an RLS-protected table with no
  client read/write policy.
- Authenticated users can start Checkout only for their own saved allocation on
  an approved proposal. The amount comes from the database; the browser cannot
  submit an amount, currency, or another roommate's user ID.
- The API server creates the hosted session with a stable Stripe idempotency key
  and validates the returned Test Mode session before storing its URL.
- The webhook endpoint receives the raw request body, verifies Stripe's
  signature, rejects live-mode events, and asks a restricted database function
  to re-check the saved proposal, allocation, user, session, amount, currency,
  and payment mode. Stripe event IDs are deduplicated in PostgreSQL.
- Direct client writes to contribution records are revoked. Only the server's
  signed-webhook RPC can record a test outcome.
- A proposal-delete trigger removes only its associated test contribution
  records. The migration does not delete or rewrite existing household,
  profile, inventory, proposal, allocation, or simulated-purchase rows.
- Contribution rows intentionally do not add a `household_id` column or an
  unreviewed proposal foreign key. This preserves compatibility with the
  existing guarded household-deletion RPC; deleting a proposal cleans up its
  contribution rows in the same transaction.

## Safe manual activation

Keep the current Homi database unchanged. Apply this only to the separate
**Homi Development** Supabase project.

1. In Supabase, confirm the project name at the top says **Homi Development**.
   Open **SQL Editor**, paste the complete contents of
   `supabase/migrations/014_m4_stripe_test_contributions.sql`, review the
   preflight and final verification query, then run it once. If the preflight
   stops, do not remove the guard or rerun a partial version; share the exact
   error first.
2. Before switching the app, preserve the original Homi `SUPABASE_URL` and
   `SUPABASE_PUBLISHABLE_KEY`. They currently exist in Replit's **Shared**
   Secrets and point the app at the original Homi project. Replit does not allow
   a conflicting Shared value to be overridden by a Development value. If you
   want to keep the original project available, first copy its current values
   from the Homi Supabase dashboard into Production Secrets (if production is
   used), remove the Shared versions, then add the Homi Development URL and
   publishable key under Development. Do not change Shared values until the
   original values have been preserved.
3. Add these Development Secrets:
   - `HOMI_TEST_CHECKOUT_ENABLED`: the literal value `true`. This explicit
     development-only switch is required in addition to test keys.
   - `STRIPE_SECRET_KEY`: a Stripe **test** API key (`sk_test_...`); never use
     an `sk_live_...` key.
   - `STRIPE_WEBHOOK_SECRET`: the `whsec_...` signing secret from the
     development test webhook endpoint.
   - `SUPABASE_SECRET_KEY` (preferred) or the existing
     `SUPABASE_SERVICE_ROLE_KEY`: the Homi Development server key. This key is
     highly privileged and must stay in Replit Development Secrets only, never
     in browser code or Shared/Production Secrets.
4. In Stripe's **Test Mode**, create a webhook endpoint pointing at the current
   Replit development host plus `/api/stripe/webhook`. Subscribe to the snapshot
   events `checkout.session.completed`,
   `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, and
   `checkout.session.expired`. Copy the endpoint's signing secret into the
   Development `STRIPE_WEBHOOK_SECRET`.
5. Use a disposable Homi Development household and an approved proposal whose
   member allocation is at least CAD $0.50. Test with a Stripe test card only.
   Confirm the saved share and Test Mode status in Homi, resend the same webhook
   event to check duplicate handling, and verify the data in the development
   database. Do not use a real card or production household.

Do not publish until there is separate approval and a production-specific
security review. Production keys are rejected by the application code, and the
Checkout creation path is restricted to the Replit development origin.

## Automated verification run

Local checks use a generated Stripe test signature and mocked Supabase RPC
responses; they do not make Stripe API calls or access a database. They cover
test-key rejection of live keys, signature acceptance/rejection, signed
success/failure/expiry event routing, duplicate-event response handling,
live-mode rejection, database authorization errors, raw-body webhook ordering,
server-owned amounts, and migration security constraints.

These local checks do **not** prove the live Supabase RLS policies, database
function behavior, connected webhook delivery, roommate account isolation, or
post-refresh status visibility. Those remain pending the manual Development
setup above. Results must be recorded only after those checks actually run.

### Results completed — 2026-11-17

- Workspace TypeScript checks passed.
- 10 Stripe-specific local tests passed; 32 existing API tests passed.
- API server and Homi web production builds passed. Vite emitted existing
  sourcemap and large-bundle warnings, but no build error.
- The API returned HTTP 200 from `/api/healthz`; the Homi preview loaded its
  sign-in screen. The browser is not signed in, so the protected Purchases page
  was not visually verified.
- No Supabase SQL was applied and no Stripe network call, Checkout Session, or
  charge was created.
- A read-only secret-existence check found no Stripe test key, webhook secret,
  feature flag, or Supabase server key. `SUPABASE_URL` and
  `SUPABASE_PUBLISHABLE_KEY` exist in Shared Secrets and the app currently
  points at the original Homi project. Their values were not read or displayed.

## References

- [Stripe Checkout](https://docs.stripe.com/checkout)
- [Stripe webhook signature verification](https://docs.stripe.com/webhooks/signature)
- [Stripe testing](https://docs.stripe.com/testing)
