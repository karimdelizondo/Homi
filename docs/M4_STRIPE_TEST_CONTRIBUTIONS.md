# M4 — Stripe Test Mode contributions

## Scope and current status

This feature lets an authenticated roommate open Stripe-hosted Checkout for
their already-saved CAD share of an approved Homi proposal. Only Stripe
**Test Mode** keys are accepted. A signed Stripe webhook can update the test
status. The authenticated success-return and Purchases-reopen flows also retrieve
the Checkout Session and its genuine Stripe event server-side; the browser
redirect alone never marks a contribution paid.

Stripe Test Mode contributions do not pool or transfer funds, place a retailer
order, change inventory, or enable live Stripe, Crossmint, or any other real
payment flow. Separately, the simulated-purchase action can now apply its saved
package quantity to inventory in the app's simulation; see
`docs/M3_SIMULATED_PURCHASE_INVENTORY.md`.

**The implementation is prepared and the user reports that migration 014 was
applied.** The attached Supabase export shows all 12 post-install assertions
returned `true`. The export does not identify the project, so the project target
is based on the user's report and the prior instruction to apply it in Homi
Development. Development configuration and a user-reported test Checkout have
since been attempted (see the dated results below). End-to-end webhook processing
has not yet passed; this task remains incomplete.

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
- Direct client writes to contribution records are revoked. Only the server can
  pass a genuine Stripe event through the existing validation and deduplication
  RPC, after either signature verification or authenticated Stripe API retrieval.
- A proposal-delete trigger removes only its associated test contribution
  records. The migration does not delete or rewrite existing household,
  profile, inventory, proposal, allocation, or simulated-purchase rows.
- Contribution rows intentionally do not add a `household_id` column or an
  unreviewed proposal foreign key. This preserves compatibility with the
  existing guarded household-deletion RPC; deleting a proposal cleans up its
  contribution rows in the same transaction.

## Safe manual activation

Test Checkout is restricted to the Replit **Development** runtime, even when
the selected Supabase target is original Homi. Production deployments and Live
Mode remain blocked.

1. The user reports that migration 014 was run in Homi Development; the attached
   export confirms 12 security/schema assertions passed. The original Homi
   project's migration state is unknown. Run
   `docs/M4_ORIGINAL_HOMI_PREFLIGHT.sql` in its Supabase SQL Editor first. If
   all contribution objects already exist, do not rerun migration 014. If none
   exist and the base-schema checks pass, migration 014 may be applied there.
   Stop for review if the result shows a partial installation.
2. The shared `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` continue to select
   original Homi by default. `HOMI_USE_DEVELOPMENT_BACKEND=true` selects Homi
   Development instead. Both use the same development-only Stripe Test Mode
   API key and webhook endpoint; signed session metadata directs each webhook
   to the database where that Checkout was created.
3. Homi Development's existing service key remains in
   `HOMI_DEV_SUPABASE_SECRET_KEY`. Original Homi needs a separate
   `HOMI_ORIGINAL_SUPABASE_SECRET_KEY` in the Development-only Secrets
   environment. It is privileged; never place it in browser code, Shared
   Secrets, or Production Secrets. No original-Homi checkout is ready until
   this secret and migration 014 are confirmed.
4. The current `HOMI_DEV_TEST_CHECKOUT_ENABLED=true`,
   `HOMI_DEV_STRIPE_SECRET_KEY` (`sk_test_...` or restricted `rk_test_...`),
   and `HOMI_DEV_STRIPE_WEBHOOK_SECRET` are Development-only. Never use an
   `sk_live_...` key. The endpoint must subscribe to
   `checkout.session.completed`,
   `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, and
   `checkout.session.expired`.
5. Test with an approved proposal and CAD $0.50-or-higher share, using a Stripe
   test card only. Verify one stored event and one paid row in the selected
   database. Test Mode contributions never fund purchases or update inventory.

Do not publish until there is separate approval and a production-specific
security review. Production keys are rejected by the application code, and the
Checkout creation path is restricted to the Replit development origin.

## Both Supabase targets — 2026-11-20

- Checkout configuration now follows the selected Supabase target: original
  Homi by default, or Homi Development when
  `HOMI_USE_DEVELOPMENT_BACKEND=true`. Webhook events use a signed server-set
  metadata field to route to the same target used when the Checkout was created.
- Older sessions without that field continue to route to Homi Development,
  the only target supported when those sessions were created.
- The code and tests are prepared, but original Homi is not ready yet: the
  original service-role secret is absent and its migration 014 installation
  must be checked. No production app was published and no database was
  modified.

## Development checkout readiness correction — 2026-11-20

- The top-of-page warning appeared because `HOMI_USE_DEVELOPMENT_BACKEND` was
  absent. The Development-only `HOMI_DEV_TEST_CHECKOUT_ENABLED=true` flag and
  the required Development secrets were already present, but the API correctly
  refused checkout while the app still selected the shared/original Homi
  Supabase project.
- The flag was briefly set in Development only, then removed at the user's
  request to return the app to original Homi. The API was restarted; `/api/config`
  reports Supabase configured and `/api/healthz` returns HTTP 200. No database,
  Stripe setting, payment, or Production value was changed.
- The Development preview now defaults to original Homi again. Stripe Test Mode
  checkout remains disabled unless the user opts back into Homi Development.
- The user saw `Paid · Test Mode`. Recent API logs showed only purchase reads,
  with no Checkout Session creation or webhook after the backend switch. This
  label corresponds to the earlier recorded Test Mode contribution; no new
  payment occurred.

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

### Development migration verification — user-run

The user reports applying migration 014. Their attached SQL export returned
`true` for all 12 checks: contribution/session/event tables installed; RLS on
all three; client write and private reads blocked; idempotency key hidden;
authenticated start RPC enabled; authenticated attach and webhook RPCs blocked;
service-role attach and webhook RPCs enabled; anonymous start RPC blocked. The
export does not name the Supabase project, so the target is based on the user's
report and the earlier instruction to use Homi Development. These results do
not verify the application is connected to that project or complete a Checkout
flow.

### Results completed — 2026-11-17

- Workspace TypeScript checks passed.
- 10 Stripe-specific local tests passed; 32 existing API tests passed.
- API server and Homi web production builds passed. Vite emitted existing
  sourcemap and large-bundle warnings, but no build error.
- The API returned HTTP 200 from `/api/healthz`; the Homi preview loaded its
  sign-in screen. The browser is not signed in, so the protected Purchases page
  was not visually verified.
- No Supabase SQL was applied by Replit Agent, and no Stripe network call,
  Checkout Session, or charge was created.
- A read-only secret-existence check found no Stripe test key, webhook secret,
  feature flag, or Supabase server key. `SUPABASE_URL` and
  `SUPABASE_PUBLISHABLE_KEY` exist in Shared Secrets and point at original
  Homi. The Development-only `HOMI_DEV_*` variables were not present at that
  check. Secret values were not read or displayed.
- After updating the code to use explicit Development-only Supabase and Stripe
  variable names, the API suite passed all 10 Stripe tests, workspace typecheck passed, and the
  API build passed. A regression test verifies the Test Checkout flow is not
  enabled until Development Supabase settings are provided and rejects the
  original Shared Homi URL when configured as the Development URL.
- The API was restarted cleanly after those changes and `/api/healthz` returned
  HTTP 200. Live database requests and Stripe Checkout/webhook flows remain
  untested.
- The user added Homi Development URL, publishable key, and server key as
  Development secrets. A sanitized `/api/config` check confirmed the app uses
  that Development URL, that it differs from Shared original Homi, and that
  public configuration is complete. The sign-in page loaded; the browser was
  not signed into a Development account. No Stripe test credentials are set.

### Development Test Mode setup — 2026-11-18

- The user added the Development Stripe Test Mode API key and webhook signing
  secret through Replit Secrets. The Test Mode webhook endpoint was created in
  Stripe with the Checkout events required by this app.
- `HOMI_DEV_TEST_CHECKOUT_ENABLED=true` was set in the Development environment
  only. The API workflow was restarted; startup completed and `/api/healthz`
  returned HTTP 200. No Stripe API request or Checkout Session was created by
  this setup.
- The user created a new account in the Development-connected app. The
  authenticated household-list request returned HTTP 200. A disposable
  Development household was created (API returned HTTP 201), and the user added
  a toilet-paper inventory item (API returned HTTP 201).
- The first product-offer search, made after a postal code was entered,
  returned a generic SerpApi failure; the API log recorded HTTP 503 but not the
  provider error category, so the postal-code cause has not been independently
  verified. A later user-initiated search returned HTTP 200, and the user
  reported that toilet-paper results appeared. Both attempts count against the
  application's monthly search cap; no further search was made by the agent.
- The user reports that toilet-paper offers appeared and selected a Walmart
  listing. The proposal was created successfully (API returned HTTP 201), then
  approved in the app. No additional product search was performed by the agent.
- The contribution-checkout API returned HTTP 200 and created a Stripe Test
  Mode Checkout Session. The user reports Stripe displayed a successful test
  payment and returned to Purchases. After refresh, Homi still displayed
  "Continue Test Checkout", correctly reflecting that no verified webhook has
  updated the saved contribution status.
- API logs contain no POST to `/api/stripe/webhook`, and the Stripe endpoint
  initially showed zero deliveries. The endpoint configuration was imported
  from Live Mode into Test Mode, the user updated
  `HOMI_DEV_STRIPE_WEBHOOK_SECRET` to the Test Mode endpoint's signing secret,
  and the API restarted cleanly. The user also reports that Stripe's Test Mode
  Events view contains no events, so the matching Stripe account/environment
  for the app's test key still needs verification. Webhook delivery and
  persisted `paid_test` status remain unverified; no real payment, retailer
  order, or transfer has occurred.
- A later Workbench Logs screenshot, with POST requests included, showed only
  `POST /v1/webhook_endpoints` and no `POST /v1/checkout/sessions` for the
  checkout window. The Stripe account/environment currently viewed therefore
  has not yet been shown to match the account used by Homi's Test Mode key.
  Do not repeat checkout until this context is confirmed.

## Continued acceptance verification — 2026-11-19

- User verified Stripe-originated delivery returned HTTP 200 with
  `{"received":true,"duplicate":true}` after temporarily disabling Private Preview.
  API logs also show a webhook POST returning HTTP 200 at 20:09:39 (UTC).
  The earlier HTTP 307 failures were reported as ReplShield redirects.
- Rechecked the genuine existing Test Mode event through the secured Development
  RPC: it returned `duplicate: true, status: paid_test`. No new Checkout or
  payment was created. This verifies persisted paid state and duplicate handling;
  it is not an independent direct SQL row-count audit.
- Notifications table exists: Development REST reports table permission denied,
  not a missing relation. Authenticated notifications and purchases requests
  in application logs return HTTP 200. Do not rerun migration 008 blindly:
  it uses non-idempotent CREATE statements. Full trigger/policy installation
  and migration history are still unverified.
- The service role is intentionally denied direct reads of contribution/session/
  event tables. No authorized Supabase management connection or Development SQL
  connection is available. `docs/M4_DEVELOPMENT_READ_ONLY_AUDIT.sql` supplies a
  read-only catalog and exact-row-count audit; no grants were relaxed.
- Local verification: 10 Stripe tests, 32 API regression tests, and workspace
  TypeScript checks passed. Live cancelled/failed payment scenarios and
  authenticated rendered UI remain unverified. HTTP 200 purchase responses
  alone do not establish what was displayed.
- Code maps the stored paid state to the Test Mode contribution display. Test
  contributions must not change real household balances or simulated purchase
  expense allocations: they are explicitly non-settling demonstrations.
- Private-preview access remains unresolved. Replit documents Development
  external access tokens as the supported private-preview webhook mechanism.
  Token creation requires user-controlled security settings; controls may
  require an existing private publication. No publication, privacy changes,
  new hosting, account changes, or paid service was enabled by this work.
  Development URLs are temporary, so this is not a permanent hosting guarantee.
- Task remains incomplete pending private-preview delivery, full database audit,
  authenticated UI confirmation, and the outstanding live failure/cancel tests.

## Verification history

### Development credential and endpoint audit — 2026-11-19

- The first read-only inspection found `HOMI_DEV_STRIPE_SECRET_KEY` had a
  webhook-signing-secret format rather than an API-key format. Homi correctly
  refused to make Stripe calls. The user replaced that Development secret
  through Replit's secure Secrets flow; its value was never displayed.
- The corrected test API key identifies Stripe account `acct_1UajKLFmkdHCmbdT`
  (`Homi sandbox`) and can retrieve an existing completed `cs_test_` Checkout
  Session with `payment_status=paid` and Homi contribution metadata.
- The separately connected Stripe integration identifies account
  `acct_1UcuKMIeelYcO5Na` (`Homi Sandbox`), with no webhook endpoints. It is a
  different sandbox account from the one Homi's configured API key and prior
  Checkout use. We did not change or configure that other account.
- In the API-key account, we created enabled Test Mode endpoint
  `we_1Udax0FmkdHCmbdTuVLV8Txr` for the current Replit Development origin at
  `/api/stripe/webhook`, subscribed to completion, async success, async failure,
  and expiry events. The signing secret was not printed. Live Mode settings
  were not changed.
- `HOMI_DEV_STRIPE_WEBHOOK_SECRET` has the expected `whsec_` shape, but it has
  not been confirmed as the new endpoint's secret. A signed event has not yet
  been delivered to the new endpoint.
- The public HTTPS webhook route answered an unsigned POST with HTTP 400 and
  `A signed Stripe event is required.`, confirming that the route is reachable
  and rejects unsigned requests. `/api/healthz` returned HTTP 200.
- Using the exact completed Test Mode event retrieved from Stripe
  (`evt_1UdDdtFmkdHCmbdTTl8KKrBe`), a locally signed delivery to the running
  webhook returned HTTP 200 with `duplicate: false`; the secured database
  function returned `paid_test`. Repeating the same event returned HTTP 200
  with `duplicate: true` and the stored `paid_test` status. This verifies the
  signature handler, Development RPC write, and deduplication path using
  genuine Stripe event data. The POSTs were sent locally by the test script, not
  delivered by Stripe's webhook service.
- All 10 Stripe-specific automated tests passed, covering Test Mode key
  restrictions, raw-body signature verification, event routing, duplicates,
  amount/user validation, and migration security assertions. These use local
  mocks/signatures and do not prove live database writes or real Stripe delivery.
- The app's Development Supabase URL is configured and distinct from the
  original Homi URL. Migration 014 was previously reported applied with all 12
  SQL assertions true. A direct table probe confirmed the private session table
  exists but intentionally denied a guessed `id` column; direct reads of the
  contribution table are blocked as designed. These probes do not replace a
  fresh SQL verification or prove a signed event's database result.
- Migration 008 is present in the repository, but its Development installation
  history was not independently checked. It is unrelated to Stripe contribution
  processing, so no migration or database changes were made.
- **Still blocked:** ask Stripe to resend the completed event to the new
  endpoint, then verify Stripe's own delivery record shows HTTP 200. The
  contribution has already been updated and duplicate handling verified. Do not
  mark the integration complete until Stripe-originated delivery is confirmed.

## Original Homi session recovery — 2026-11-21

- With the app unpublished and Private Preview left enabled, the server-side
  Test Mode Stripe client retrieved Checkout Session
  `cs_test_a0QIWjD0kUsOswW6Tn89qlbMcPIjZ3I27g7DBZb6gjDkWqcP24OT8sSuf0`.
  Stripe returned `payment_status=paid`, `status=complete`, `livemode=false`,
  CAD 999 cents, and `mode=payment`. Its metadata targeted `original_homi`;
  `client_reference_id` matched contribution
  `5e69adfb-92a5-4020-9da3-967503160e77`.
- Stripe also returned the matching genuine Test Mode
  `checkout.session.completed` event
  `evt_1UeKYsFmkdHCmbdT3FEP6ka7`. Homi's existing payment-completion function
  passed it to the Original Homi RPC, which validated the saved session,
  contribution/proposal/household/member identifiers, CAD amount, and saved
  allocation before returning `duplicate=false, status=paid_test`.
- Reprocessing that same Stripe event returned
  `duplicate=true, status=paid_test`, confirming event idempotency and that the
  contribution remains paid in Test Mode. No additional Checkout Session or
  payment was created. The app's Purchases UI maps this status to
  “Paid · Test Mode.”
- This was a server-side Stripe API retrieval followed by the existing
  idempotent completion logic; it was **not** a Stripe-originated HTTP webhook
  delivery. Private Preview stayed enabled and the app was not published. The
  reported 307 ReplShield redirect therefore remains unresolved, and a
  signed-in visual refresh of the Purchases page is still needed to confirm the
  rendered status. No real charge, retailer order, or transfer occurred.

## Automatic Test Mode confirmation — code prepared 2026-11-21

- Checkout creation now includes Stripe's literal `{CHECKOUT_SESSION_ID}` token
  in the success URL.
- When the signed-in buyer returns to Purchases, the API retrieves the session
  using Homi's existing Test Mode key. It compares the saved owner, household,
  proposal, contribution, session ID, amount, CAD currency, and database target
  before accepting the result. It then retrieves the matching genuine Stripe
  event and sends it through the existing idempotent completion RPC. The browser
  never sends an amount or payment status.
- Reopening Purchases also checks up to 20 of that buyer's pending saved
  sessions. This is a one-time check per page mount, not a repeated request on
  the existing 20-second purchase-list refresh. A refresh or webhook/return race
  reuses the same event-deduplication logic.
- `supabase/migrations/015_m4_checkout_confirmation.sql` adds a read-only,
  membership-checked lookup RPC for private session IDs. It grants execution
  only to `service_role`; ordinary authenticated and anonymous roles are
  explicitly denied. It does not update or delete existing data. The user
  confirmed the query ran in Original Homi, and all four post-install checks
  returned `true`.
- Local verification passed: 13 Stripe tests, 46 existing API tests,
  API-server and Homi typechecks, and generated API-schema typechecks. Both
  workflows restarted successfully; `/api/healthz` returned `{"status":"ok"}`.
  A sanitized runtime check confirmed the preview still targets Original Homi
  (`xutfsypqpznqqclccnot`). The public sign-in page loaded.
- User completed one new sandbox checkout from a disposable Original Homi
  household. The API created the session and the correct household's return
  confirmation both returned HTTP 200; Purchases then loaded successfully and
  the user reported the item displayed as paid. One confirmation attempt using a
  different household context returned 404, and the correct household request
  succeeded; no cross-household contribution was exposed or changed.
- A read-only lookup of the matching Stripe event and saved Original Homi
  session returned one matching row with `status=paid_test`; the saved
  contribution ID, amount, and CAD currency matched the paid Test Mode session.
  Replaying that same genuine event through Homi's local signed webhook handler
  returned HTTP 200 with `duplicate=true`. This verifies the idempotent
  completion path; it is not a Stripe-originated webhook delivery.
- The existing unique partial index still limits each proposal/member to one
  `paid_test` contribution, and the session lookup returned exactly one matching
  contribution. A separate simulated-purchase history request returned HTTP
  201; it remains mock history only and is not a retailer order or payment.
- The user completed the return-to-Purchases flow. The close-Checkout-before-
  return fallback is implemented and its empty-session response was tested, but
  a paid pending session has not been used to exercise that exact recovery
  branch. No additional sandbox payment was created for that test.
- The Stripe dashboard's external webhook delivery can still be redirected by
  Private Preview (307). The app remains unpublished and Private Preview stays
  enabled; successful buyer-return confirmation does not depend on that
  external delivery. No Live Mode setting or real payment was used.
- The app remains unpublished and Private Preview remains enabled. No Live Mode
  setting, production deployment, payment record, or household data was changed.
- A signed-in test member's Original Homi API check returned HTTP 200 for
  household listing and Purchases. The test household had no proposals, items,
  or pending contributions for that account, so no new checkout was available.
  The first empty-session reconciliation request exposed a missing
  `unavailableCount: 0` in the empty response; that response was corrected.
  Retesting returned HTTP 200 with `checkedCount=0`, `updatedCount=0`, and
  `unavailableCount=0`. The account's existing paid contribution count remained
  zero; no checkout or payment was created.

- [Stripe Checkout](https://docs.stripe.com/checkout)
- [Stripe webhook signature verification](https://docs.stripe.com/webhooks/signature)
- [Stripe testing](https://docs.stripe.com/testing)
