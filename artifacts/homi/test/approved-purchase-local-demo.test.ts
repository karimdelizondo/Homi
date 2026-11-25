import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { PurchaseProposal } from '@workspace/api-client-react';
import { getApprovedPurchaseForLocalDemo } from '../src/lib/approved-purchase-local-demo';

const purchasesPage = readFileSync(new URL('../src/pages/purchases.tsx', import.meta.url), 'utf8');
const offersDialog = readFileSync(new URL('../src/components/product-offers-dialog.tsx', import.meta.url), 'utf8');
const purchasesRoute = readFileSync(new URL('../../api-server/src/routes/purchases.ts', import.meta.url), 'utf8');
const localDemo = readFileSync(new URL('../src/components/local-mock-checkout-demo.tsx', import.meta.url), 'utf8');

function proposal(status: PurchaseProposal['status']): PurchaseProposal {
  return {
    id: 'proposal-retailer-choice',
    householdId: 'household-a',
    itemName: 'Dish soap',
    productTitle: 'Dish soap refill pouch',
    retailer: 'Retailer example',
    productUrl: 'https://retailer.example/dish-soap',
    listedPrice: '$7.50',
    currencyCode: null,
    estimatedTotalCents: 750,
    estimateBasis: 'household_estimate',
    packageCount: 1,
    unitsPerPackage: 1,
    inventoryUnit: 'bottle',
    status,
    createdByName: 'Roommate',
    createdAt: '2026-01-01T00:00:00.000Z',
    decisionAt: status === 'approved' ? '2026-01-02T00:00:00.000Z' : null,
    decisionByName: status === 'approved' ? 'Admin' : null,
    allocations: [],
    contributions: [],
  };
}

test('only the exact admin-approved purchase proposal is eligible for the local demo', () => {
  const approved = proposal('approved');
  const eligible = getApprovedPurchaseForLocalDemo(approved);
  assert.strictEqual(eligible, approved);
  assert.equal(eligible?.id, 'proposal-retailer-choice');
  assert.equal(eligible?.retailer, 'Retailer example');
  assert.equal(eligible?.productTitle, 'Dish soap refill pouch');
  assert.equal(eligible?.productUrl, 'https://retailer.example/dish-soap');
  assert.equal(eligible?.listedPrice, '$7.50');
  assert.equal(eligible?.estimateBasis, 'household_estimate');
  assert.equal(eligible?.packageCount, 1);
  assert.equal(eligible?.unitsPerPackage, 1);

  for (const status of ['awaiting_approval', 'rejected', 'recorded_simulated'] as const) {
    assert.equal(getApprovedPurchaseForLocalDemo(proposal(status)), null);
  }
  assert.equal(
    getApprovedPurchaseForLocalDemo({
      ...approved,
      productTitle: '[Homi sample] Dish soap',
    }),
    null,
  );
});

test('Shelf selection already sends listing details into the household purchase proposal', () => {
  for (const field of [
    'productTitle: proposalOffer.title',
    'retailer: proposalOffer.retailer',
    'productUrl: proposalOffer.productUrl',
    'listedPrice: proposalOffer.listedPrice',
    'currencyCode: proposalOffer.currencyCode',
    'estimateBasis',
    'packageCount: parsedPackageCount',
    'unitsPerPackage: parsedUnitsPerPackage',
  ]) {
    assert.ok(offersDialog.includes(field), `Shelf proposal payload should retain ${field}`);
  }
  assert.match(purchasesRoute, /p_product_title: body\.productTitle\.trim\(\)/);
  assert.match(purchasesRoute, /p_retailer: body\.retailer\.trim\(\)/);
  assert.match(purchasesRoute, /p_product_url: productUrl\.toString\(\)/);
});

test('Purchases only renders the local demo from the approved proposal and keeps it separate from simulation', () => {
  assert.match(purchasesPage, /getApprovedPurchaseForLocalDemo\(proposal\)/);
  assert.match(purchasesPage, /localDemoProposal && \([\s\S]*?<LocalMockCheckoutDemo/);
  assert.match(purchasesPage, /proposal\.status === 'approved'[\s\S]*?Record simulated purchase/);
});

test('the shared local demo has no API client, fetch, or persistent side effects', () => {
  assert.doesNotMatch(localDemo, /@workspace\/api-client-react|fetch\s*\(|useMutation|localStorage|sessionStorage/);
  assert.match(localDemo, /This is a local demonstration, not a retailer checkout/);
  assert.match(localDemo, /creates no Crossmint request,[\s\S]*?Stripe payment/);
  assert.match(localDemo, /Simulated delivery choice — not sent to a retailer/);
  assert.match(localDemo, /Mock payment prompt withheld/);
});
