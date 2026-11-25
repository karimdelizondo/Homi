# Homi Crossmint checkout safety and pilot checklist

## Current state

- Homi's Crossmint feature flag remains disabled unless explicitly set to `true`.
- The application also has a hard-coded cart-only safety gate that remains closed. Setting the feature flag alone cannot start or advance a retailer session.
- A separate hard-coded price/currency provenance gate is also closed. Current Purchasing Agent proposal amounts are Homi estimates and do not establish a verified retailer total or currency.
- Migration 019 is review-only. The application does not apply it.
- The local mock demo is browser-only state. It does not call Crossmint, create a retailer cart, quote a price, change Homi data, or process payment.
- Crossmint Agent Checkouts uses production endpoints and can interact with real retailer websites. It is not a merchant sandbox. Retailer compatibility and cart-only behavior have not been verified for Walmart Canada, Costco Canada, or Amazon.ca.
- Homi has no payment authorization flow. It must never answer a `payment` interaction.

## Before any controlled cart-only pilot

1. Keep `CROSSMINT_AGENT_CHECKOUTS_ENABLED` disabled. Confirm the current server readiness view shows the feature disabled and Migration 019 availability accurately.
2. Review migration 019, including its new safe-input idempotency fields and RPCs. Make a verified Development backup first, then review and apply the migration only to the intended project in a separate approved change. Do not apply it to Production as part of this phase.
3. Verify the production Crossmint key in the Crossmint Console has `agent-checkouts.create`, `agent-checkouts.read`, `agent-checkouts.update`, and `agent-checkouts.cancel`. Browser-profile creation is not implemented; if merchant profiles are added later, verify `agent-checkouts.browser-profiles.create` separately. Do not share or paste the key.
4. Independently test a fresh, signed-out browser context with no saved retailer sign-in, address, card, or other payment method. Confirm retailer compatibility and inspect what happens at cart, shipping, and payment steps. A task prompt and a CAD `maxCost` are not payment safety controls.
5. Verify the retailer cannot place an order or submit payment before any Homi answer, including during retries, timeouts, browser refresh, and cancellation. Never use real household or personal information for this test.
6. Obtain a separate approval for any code change that would open either hard-coded safety gate. The cart-only and verified-price/currency gates remain closed; changing the environment flag alone will not open them. Test only with mocked API responses until that separate review is complete.
7. Keep payment authorization as a separate future decision. Do not enable a payment method or answer a payment prompt as part of a cart-only pilot.

## Response and retry rules

- Homi exposes only one standard, non-sensitive choice from a verified current request. Text, protected, payment, unknown, multi-field, expired, or ambiguous requests are rejected.
- The response ID and answer hash are reserved in the household-scoped checkout row. Retries must use the same message ID and same answer. A new answer requires a current provider request and current admin approval.
- If a response or checkout result is uncertain, refresh the saved status and inspect the retailer state. Do not start another run or send a different answer until the prior result is resolved.
- Crossmint `succeeded` means the retailer reports a confirmed purchase. It is not a Homi simulated purchase and does not automatically update Homi inventory, expenses, Stripe, or order records.

## Rollback and incident handling

- Before a pilot, leave the hard-coded gate closed and the feature flag off; no rollback is needed.
- If a separately approved pilot is later enabled, turn the feature flag off first, then use the authorized cancellation path for active runs. Inspect any `uncertain`, `reconciliation_required`, or `succeeded` result with the retailer before retrying or changing data.
- Do not drop migration 019 or delete checkout records as a rollback shortcut. Any schema rollback must be separately reviewed, must preserve records needed to reconcile retailer outcomes, and must not modify household, inventory, expense, or Stripe data.
