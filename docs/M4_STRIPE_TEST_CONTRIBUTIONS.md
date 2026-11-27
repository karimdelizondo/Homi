# Stripe Test Mode contributions

Homi includes a Test Mode contribution flow for a member's saved share of an
approved purchase proposal. Stripe-hosted Checkout is used for the test
contribution; the application verifies completion through Stripe event
verification or server-side retrieval, rather than trusting the browser return
page.

This feature does **not** pool or transfer funds, create a retailer order,
change inventory, or authorize Crossmint. Stripe Test Mode is not a source of
funds for a real purchase.

## Database and configuration

- The schema is defined in
  `supabase/migrations/014_m4_stripe_test_contributions.sql`. It is a manual
  migration; this repository does not apply it automatically.
- The API accepts Test Mode credentials for the Development environment only.
  Secret names used by the code include `HOMI_DEV_STRIPE_SECRET_KEY` and
  `HOMI_DEV_STRIPE_WEBHOOK_SECRET`. Set them only through the workspace's
  secure secrets manager. Never commit values, payment URLs, session IDs, or
  event IDs.
- The webhook endpoint must use a signing secret for the corresponding
  Development Test Mode endpoint. Verify event subscriptions and the selected
  Supabase target before a manual test.

## Security and interpretation

- A member can create a contribution only for their own saved allocation on an
  approved proposal. The amount is read from trusted server/database state.
- The API validates the returned session as Test Mode and checks provider
  events before recording payment status. Direct client writes are restricted.
- A test contribution is not a simulated purchase. Recording a simulated
  purchase is a separate Homi action with separate approval and contribution
  safeguards.
- Existing tests use mocks. They do not establish that a particular Supabase
  project, Stripe webhook, or provider account is currently configured.

For current general setup, see [`SETUP.md`](SETUP.md). Do not publish or enable
live payment processing based on this Test Mode implementation.
