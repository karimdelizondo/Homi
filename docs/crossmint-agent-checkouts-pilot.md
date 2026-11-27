# Crossmint Agent Checkouts: current status and safety

## Implemented in Homi

- A server-side Crossmint adapter, authenticated household routes, database
  guards for approved proposals, status/cancellation handling, and a readiness
  view are present in the source.
- A browser-only local demonstration uses mock state. It makes no Crossmint
  request, does not create a retailer cart, does not change inventory/orders/
  expenses/Stripe records, and does not process payment.
- Mocked tests cover route authorization and safety cases; they are not live
  provider or retailer tests.
- Migration 019 and a Development-only `shelf_suggestions` compatibility
  migration are present. The Development sequence intentionally skips
  migration 018 automation.

## Not enabled or verified

- `CROSSMINT_AGENT_CHECKOUTS_ENABLED` is not enabled by the checked-in
  configuration. Setting it alone is insufficient: the server also hard-blocks
  creation because Homi cannot guarantee cart-only behaviour and does not have
  verified retailer price/currency provenance.
- The project does not have a safe payment authorization flow for Crossmint.
  Homi must not answer a payment prompt. No live checkout, retailer order, or
  payment was initiated as part of this work.
- Crossmint Agent Checkouts is not a merchant sandbox. Canadian retailer
  compatibility and non-purchasing/cart-only behaviour have not been
  independently demonstrated.
- A prior user-provided Crossmint Console review reported a server key with
  Agent Checkout create/read/update/cancel permissions and no attached payment
  method. This documentation update did not read the key, verify it, or make a
  provider request. Do not put key values in source or browser configuration.
- The project owner reported that the Development migration sequence and
  verification checks completed. That report is not a live database check in
  this repository task. Always use the readiness view and read-only checks
  against the intended project before relying on remote schema state.

## Safe next steps

1. Keep the feature flag unset/false and both hard-coded creation gates closed.
2. Use the local mock for a classroom workflow demonstration; label it as a
   simulation, not a retailer checkout.
3. Before any separate pilot proposal, independently verify schema readiness in
   Development, retailer compatibility, and a signed-out browser context with
   no stored retailer/payment credentials. Do not use personal data.
4. Obtain explicit review of how to prevent any retailer order or payment
   before considering a code change to the hard-coded gates. A CAD `maxCost`
   and an AI task prompt are not payment-safety controls.
5. Choose a separate payment model and obtain payer authorization before
   designing any real payment path. Stripe Test Mode contributions do not fund
   Crossmint.

## Retry and terminal-state handling

The server stores checkout/run state through guarded household-scoped
procedures. If a provider result is uncertain, refresh and reconcile that run;
do not start another checkout or submit a different answer until the result is
resolved. Provider success must not be conflated with a Homi simulated
purchase. It does not automatically update Homi inventory, expenses, Stripe,
or order records.

## Rollback

Keep creation disabled. Do not drop migration 019 or delete checkout records as
a rollback shortcut. Any separately approved schema rollback must preserve
records needed to reconcile provider outcomes and must not alter household,
inventory, expense, or Stripe data.
