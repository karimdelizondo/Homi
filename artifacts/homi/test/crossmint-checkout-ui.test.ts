import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  canCancelCrossmintCheckout,
  canStartCrossmintCheckout,
  crossmintActionErrorMessage,
  getCrossmintAvailability,
} from '../src/lib/crossmint-checkout-ui';

const purchasesPage = readFileSync(new URL('../src/pages/purchases.tsx', import.meta.url), 'utf8');
const agentPage = readFileSync(new URL('../src/pages/purchasing-agent.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/components/crossmint-checkout-panel.tsx', import.meta.url), 'utf8');

test('disabled and unconfigured backend states never enable a checkout start', () => {
  for (const code of ['CROSSMINT_DISABLED', 'CROSSMINT_NOT_CONFIGURED']) {
    const availability = getCrossmintAvailability({
      isLoading: false,
      error: { data: { code } },
    });
    assert.equal(availability, 'disabled');
    assert.equal(canStartCrossmintCheckout({
      isAdmin: true,
      proposalStatus: 'authorized',
      availability,
      retailerCount: 1,
      lineCount: 1,
      isPending: false,
    }), false);
  }
});

test('migration-required state is clear and cannot start a session', () => {
  const availability = getCrossmintAvailability({
    isLoading: false,
    error: { data: { code: 'CROSSMINT_SETUP_REQUIRED' } },
  });
  assert.equal(availability, 'setup-required');
  assert.equal(canStartCrossmintCheckout({
    isAdmin: true,
    proposalStatus: 'authorized',
    availability,
    retailerCount: 1,
    lineCount: 2,
    isPending: false,
  }), false);
  assert.match(panel, /Migration 019 needs review and approval/);
});

test('only an admin can start a checkout for an authorized, single-retailer proposal with lines', () => {
  const valid = {
    isAdmin: true,
    proposalStatus: 'authorized',
    availability: 'not-started' as const,
    retailerCount: 1,
    lineCount: 2,
    isPending: false,
  };
  assert.equal(canStartCrossmintCheckout(valid), true);
  assert.equal(canStartCrossmintCheckout({ ...valid, isAdmin: false }), false);
  assert.equal(canStartCrossmintCheckout({ ...valid, proposalStatus: 'pending_admin_authorization' }), false);
  assert.equal(canStartCrossmintCheckout({ ...valid, retailerCount: 2 }), false);
  assert.equal(canStartCrossmintCheckout({ ...valid, lineCount: 0 }), false);
  assert.equal(canStartCrossmintCheckout({ ...valid, isPending: true }), false);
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
  assert.match(crossmintActionErrorMessage({ data: { code: 'CROSSMINT_SETUP_REQUIRED' } }, 'start'), /Migration 019/i);
  assert.match(crossmintActionErrorMessage({ status: 502 }, 'cancel'), /Refresh the saved status/i);
});

test('Purchases and Smart Shopping Assistant share the same checkout panel', () => {
  assert.match(purchasesPage, /CrossmintCheckoutPanel/);
  assert.match(agentPage, /CrossmintCheckoutPanel/);
  assert.match(panel, /useGetAgentCrossmintCheckout/);
  assert.match(panel, /useCreateAgentCrossmintCheckout/);
  assert.match(panel, /useCancelAgentCrossmintCheckout/);
  assert.match(panel, /Refresh status/);
  assert.match(panel, /Separate from Stripe Test Mode/);
  assert.match(panel, /instructs Crossmint to stop before payment/);
  assert.match(panel, /does not verify a retailer order or payment/);
});
