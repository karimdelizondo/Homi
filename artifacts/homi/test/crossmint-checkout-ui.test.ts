import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  canCancelCrossmintCheckout,
  crossmintActionErrorMessage,
  crossmintSafetyOutcomeMessage,
  getCrossmintAvailability,
} from '../src/lib/crossmint-checkout-ui';

const purchasesPage = readFileSync(new URL('../src/pages/purchases.tsx', import.meta.url), 'utf8');
const agentPage = readFileSync(new URL('../src/pages/purchasing-agent.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/components/crossmint-checkout-panel.tsx', import.meta.url), 'utf8');
const localDemo = readFileSync(new URL('../src/components/local-mock-checkout-demo.tsx', import.meta.url), 'utf8');

test('disabled and unconfigured backend states never enable a checkout start', () => {
  for (const code of ['CROSSMINT_DISABLED', 'CROSSMINT_NOT_CONFIGURED']) {
    const availability = getCrossmintAvailability({
      isLoading: false,
      error: { data: { code } },
    });
    assert.equal(availability, 'disabled');
  }
});

test('migration-required state is clear and cannot start a session', () => {
  const availability = getCrossmintAvailability({
    isLoading: false,
    error: { data: { code: 'CROSSMINT_SETUP_REQUIRED' } },
  });
  assert.equal(availability, 'setup-required');
  assert.match(panel, /Migration 019 needs review and approval/);
});

test('404 means no saved session; existing session data is shown instead of a second create action', () => {
  assert.equal(getCrossmintAvailability({
    isLoading: false,
    error: { status: 404 },
  }), 'not-started');
  assert.equal(getCrossmintAvailability({
    isLoading: false,
    data: { checkoutId: 'saved' },
  }), 'existing');
});

test('cancellation requires an admin, confirmed run ID, active state, and no pending mutation', () => {
  const valid = { isAdmin: true, runId: 'run-1', status: 'running' as const, isPending: false };
  assert.equal(canCancelCrossmintCheckout(valid), true);
  assert.equal(canCancelCrossmintCheckout({ ...valid, isAdmin: false }), false);
  assert.equal(canCancelCrossmintCheckout({ ...valid, runId: null }), false);
  assert.equal(canCancelCrossmintCheckout({ ...valid, status: 'succeeded' }), false);
  assert.equal(canCancelCrossmintCheckout({ ...valid, isPending: true }), false);
});

test('uncertain provider responses require status refresh and never invite a duplicate retry', () => {
  assert.match(crossmintActionErrorMessage({ data: { code: 'CROSSMINT_UPSTREAM_ERROR' } }, 'start'), /could not confirm whether Crossmint started/i);
  assert.match(crossmintActionErrorMessage({ data: { code: 'CROSSMINT_ATTACH_REQUIRED' } }, 'start'), /Do not retry/i);
  assert.match(crossmintActionErrorMessage({ data: { code: 'CROSSMINT_DISABLED' } }, 'start'), /No retailer session was started/i);
  assert.match(crossmintActionErrorMessage({ data: { code: 'CROSSMINT_CART_ONLY_UNSAFE' } }, 'start'), /cannot guarantee cart-only behavior/i);
  assert.match(crossmintActionErrorMessage({ data: { code: 'CROSSMINT_SETUP_REQUIRED' } }, 'start'), /Migration 019/i);
  assert.match(crossmintActionErrorMessage({ status: 502 }, 'cancel'), /Refresh the saved status/i);
});

test('provider purchase, payment, currency, and uncertain statuses are clearly disclosed', () => {
  assert.match(crossmintSafetyOutcomeMessage('purchase_reported'), /merchant confirmed a purchase/i);
  assert.match(crossmintSafetyOutcomeMessage('purchase_reported'), /inventory, expenses, and payment records remain unchanged/i);
  assert.match(crossmintSafetyOutcomeMessage('payment_blocked'), /will not submit or authorize/i);
  assert.match(crossmintSafetyOutcomeMessage('currency_mismatch'), /not in CAD/i);
  assert.match(crossmintSafetyOutcomeMessage('currency_unverified'), /could not be verified/i);
  assert.match(crossmintSafetyOutcomeMessage('uncertain'), /Do not retry/i);
  assert.match(crossmintSafetyOutcomeMessage('cancel_requested'), /not confirmed/i);
});

test('Purchases and Smart Shopping Assistant share the same checkout panel', () => {
  assert.match(purchasesPage, /CrossmintCheckoutPanel/);
  assert.match(agentPage, /CrossmintCheckoutPanel/);
  assert.match(panel, /useGetAgentCrossmintCheckout/);
  assert.match(panel, /useCancelAgentCrossmintCheckout/);
  assert.match(panel, /Refresh status/);
  assert.match(panel, /Separate from Stripe Test Mode/);
  assert.match(panel, /New Crossmint runs are blocked/);
  assert.match(panel, /Crossmint defines “succeeded” as a confirmed retailer purchase/);
  assert.match(localDemo, /Local mock checkout demo/);
  assert.match(localDemo, /This is a local demonstration, not a retailer checkout/);
  assert.match(panel, /LocalMockCheckoutDemo/);
  assert.match(panel, /server scopes to verify before a later pilot/i);
  assert.match(panel, /Automatic status checks paused after 30 seconds/);
  assert.doesNotMatch(panel, /Start retailer checkout session/);
  assert.doesNotMatch(panel, /useCreateAgentCrossmintCheckout/);
});
