import test from "node:test";
import assert from "node:assert/strict";
import type { InventoryItem } from "@workspace/api-client-react";
import {
  changeSampleRetailer,
  createSampleCartLine,
  isLowStockItem,
  restoreSampleCart,
  sampleCartTotalCents,
  sampleLineProposal,
  SAMPLE_RETAILERS,
} from "../src/lib/sample-retailer-cart";

function item(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: "item-1",
    householdId: "home-1",
    name: "Dish soap",
    category: "Kitchen",
    quantity: 1,
    unit: "bottles",
    lowThreshold: 1,
    runningLow: false,
    updatedAt: "2026-01-01T00:00:00Z",
    source: "manual",
    version: 1,
    ...overrides,
  };
}

test("sample catalog is limited to the three named Canadian retailers", () => {
  assert.deepEqual(Object.keys(SAMPLE_RETAILERS).sort(), ["Amazon.ca", "Costco Canada", "Walmart Canada"]);
  for (const retailer of Object.values(SAMPLE_RETAILERS)) {
    const url = retailer.searchUrl("toilet paper");
    assert.equal(new URL(url).protocol, "https:");
    assert.match(retailer.sampleLabel.toLowerCase(), /sample/);
  }
});

test("cart contains only low or out-of-stock inventory and uses known pack sizes", () => {
  assert.equal(isLowStockItem(item({ quantity: 0, lowThreshold: 1 })), true);
  assert.equal(isLowStockItem(item({ quantity: 1, lowThreshold: 1 })), true);
  assert.equal(isLowStockItem(item({ quantity: 8, lowThreshold: 2 })), false);
  assert.equal(isLowStockItem(item({ quantity: 8, lowThreshold: 2, runningLow: true })), true);

  const toiletPaper = createSampleCartLine(item({
    id: "tp-1",
    name: "Toilet paper",
    unit: "rolls",
  }), "Walmart Canada", "00000000-0000-4000-8000-000000000001");
  assert.equal(toiletPaper.unitsPerPackage, 12);
  assert.match(toiletPaper.samplePackageDescription, /12 rolls per package/);
  assert.match(toiletPaper.sampleTitle, /sample/i);
});

test("retailer selection recalculates the estimate and preserves independent line identity", () => {
  const line = createSampleCartLine(item(), "Walmart Canada", "00000000-0000-4000-8000-000000000001");
  const selected = changeSampleRetailer(line, "Amazon.ca", "00000000-0000-4000-8000-000000000002");
  assert.equal(selected.retailer, "Amazon.ca");
  assert.equal(selected.samplePriceCents, SAMPLE_RETAILERS["Amazon.ca"].priceCents);
  assert.notEqual(selected.idempotencyKey, line.idempotencyKey);
  assert.equal(new URL(selected.retailerSearchUrl).hostname, "www.amazon.ca");
});

test("cart subtotal and proposal payload use CAD household estimates only", () => {
  const line = createSampleCartLine(item(), "Walmart Canada", "00000000-0000-4000-8000-000000000001");
  const twoPackages = { ...line, packageCount: 2 };
  assert.equal(sampleCartTotalCents([line, twoPackages]), line.samplePriceCents * 3);
  const proposal = sampleLineProposal(twoPackages);
  assert.deepEqual(Object.keys(proposal).sort(), [
    "currencyCode",
    "estimateBasis",
    "estimatedTotalCents",
    "idempotencyKey",
    "itemId",
    "itemName",
    "listedPrice",
    "packageCount",
    "productTitle",
    "productUrl",
    "retailer",
    "unitsPerPackage",
  ]);
  assert.equal(proposal.currencyCode, "CAD");
  assert.equal(proposal.estimateBasis, "household_estimate");
  assert.equal(proposal.listedPrice, null);
  assert.equal(proposal.estimatedTotalCents, line.samplePriceCents * 2);
  assert.equal(proposal.packageCount, 2);
  assert.match(proposal.productTitle, /sample/i);
});

test("restoring a temporary cart preserves successful and retry idempotency state", () => {
  const stock = item();
  const saved = [{
    ...createSampleCartLine(stock, "Costco Canada", "00000000-0000-4000-8000-000000000003"),
    packageCount: 2,
    submitted: true,
  }];
  const restored = restoreSampleCart(saved, [stock]);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].idempotencyKey, saved[0].idempotencyKey);
  assert.equal(restored[0].submitted, true);
  assert.equal(restored[0].packageCount, 2);
});

test("a new or corrupted session cart starts empty instead of auto-submitting stock", () => {
  const stock = item();
  assert.deepEqual(restoreSampleCart(null, [stock]), []);
  assert.deepEqual(restoreSampleCart({ invalid: true }, [stock]), []);
});
