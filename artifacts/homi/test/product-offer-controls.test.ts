import assert from "node:assert/strict";
import test from "node:test";
import type { ProductOffer } from "@workspace/api-client-react";
import {
  DEFAULT_PRODUCT_OFFER_FILTERS,
  comparableUnitPrice,
  filterAndSortProductOffers,
  hasActiveOfferFilters,
  hasComparableUnitPrices,
  hasCustomerRatings,
  listedPriceAmount,
  resetProductOfferFilters,
  shouldExpandExcludedResults,
  updateRetailerFilter,
  type ProductOfferFilters,
} from "../src/lib/product-offer-controls";

function offer(overrides: Partial<ProductOffer> = {}): ProductOffer {
  return {
    id: "offer-1",
    title: "Sample listing",
    retailer: "Walmart",
    listedPrice: "$10.00",
    packDetails: null,
    packageQuantity: null,
    packageUnit: null,
    packageType: "unknown",
    calculatedUnitPrice: null,
    currencyCode: null,
    currencyConfirmed: false,
    providerDetails: [],
    availability: null,
    productUrl: "https://example.com/item",
    productUrlType: "retailer",
    localAvailabilityStatus: "unknown",
    localStorePresence: "unknown",
    localCoverageSource: null,
    localCoverageCheckedAt: null,
    localPriceStatus: "provider_listing_only",
    eligibleForLocalPriceRanking: false,
    offerTier: "calgary_delivery",
    exclusionReason: null,
    ...overrides,
  };
}

const filters = (overrides: Partial<ProductOfferFilters> = {}): ProductOfferFilters => ({
  ...DEFAULT_PRODUCT_OFFER_FILTERS,
  ...overrides,
});

test("price sorts order numeric listed amounts and leave missing prices last", () => {
  const results = [
    offer({ id: "middle", listedPrice: "CA$12.00" }),
    offer({ id: "missing", listedPrice: null }),
    offer({ id: "low", listedPrice: "$8.50" }),
  ];
  const ascending = filterAndSortProductOffers(results, [], filters({ sort: "price-asc" }));
  const descending = filterAndSortProductOffers(results, [], filters({ sort: "price-desc" }));
  assert.deepEqual(ascending.offers.map((entry) => entry.id), ["low", "middle", "missing"]);
  assert.deepEqual(descending.offers.map((entry) => entry.id), ["middle", "low", "missing"]);
  assert.equal(listedPriceAmount("US$8.50"), 8.5);
  assert.equal(listedPriceAmount("not a price"), null);
});

test("price range excludes unpriced entries only while a range is active", () => {
  const results = [
    offer({ id: "in-range", listedPrice: "$10.00" }),
    offer({ id: "no-price", listedPrice: null }),
    offer({ id: "too-high", listedPrice: "$25.00" }),
  ];
  assert.deepEqual(
    filterAndSortProductOffers(results, [], filters({ minPrice: "9", maxPrice: "12" })).offers.map((entry) => entry.id),
    ["in-range"],
  );
  assert.deepEqual(
    filterAndSortProductOffers(results, [], DEFAULT_PRODUCT_OFFER_FILTERS).offers.map((entry) => entry.id),
    ["in-range", "no-price", "too-high"],
  );
});

test("retailer selection filters both visible and collapsed listings", () => {
  const visible = [offer({ id: "walmart", retailer: "Walmart" })];
  const excluded = [
    offer({ id: "costco", retailer: "Costco", offerTier: "excluded" }),
    offer({ id: "amazon", retailer: "Amazon", offerTier: "excluded" }),
  ];
  const result = filterAndSortProductOffers(
    visible,
    excluded,
    filters({ retailers: ["Costco"] }),
  );
  assert.deepEqual(result.offers, []);
  assert.deepEqual(result.excludedOffers.map((entry) => entry.id), ["costco"]);
});

test("delivery evidence filters use the provider-backed listing tiers", () => {
  const visible = [
    offer({ id: "calgary", offerTier: "calgary_delivery" }),
    offer({ id: "canadian", offerTier: "canadian_delivery" }),
  ];
  const excluded = [offer({ id: "excluded", offerTier: "excluded" })];
  assert.deepEqual(
    filterAndSortProductOffers(visible, excluded, filters({ delivery: "canadian" }))
      .offers.map((entry) => entry.id),
    ["canadian"],
  );
  const excludedResult = filterAndSortProductOffers(visible, excluded, filters({ delivery: "excluded" }));
  assert.deepEqual(excludedResult.excludedOffers.map((entry) => entry.id), ["excluded"]);
  assert.equal(shouldExpandExcludedResults(filters({ delivery: "excluded" }), 1), true);
});

test("default order remains untouched, and reset restores the relevance presentation", () => {
  const original = [offer({ id: "second", listedPrice: "$20" }), offer({ id: "first", listedPrice: "$5" })];
  const defaultResult = filterAndSortProductOffers(original, [], DEFAULT_PRODUCT_OFFER_FILTERS);
  assert.deepEqual(defaultResult.offers.map((entry) => entry.id), ["second", "first"]);

  const selected = filters({ sort: "price-asc", retailers: ["Walmart"], minPrice: "5" });
  assert.equal(hasActiveOfferFilters(selected), true);
  assert.deepEqual(
    filterAndSortProductOffers(original, [], DEFAULT_PRODUCT_OFFER_FILTERS).offers.map((entry) => entry.id),
    ["second", "first"],
  );
  assert.equal(hasActiveOfferFilters(DEFAULT_PRODUCT_OFFER_FILTERS), false);
});

test("missing rating and unverified unit data never become comparable values", () => {
  const unknown = offer({
    listedPrice: null,
    currencyCode: null,
    currencyConfirmed: false,
    packageQuantity: null,
    packageUnit: null,
    calculatedUnitPrice: null,
  });
  assert.equal(comparableUnitPrice(unknown), null);
  assert.equal(hasComparableUnitPrices([unknown]), false);
  assert.equal(hasCustomerRatings([unknown]), false);
});

test("unit-price sort requires confirmed comparable CAD package data", () => {
  const verified = offer({
    id: "verified",
    currencyCode: "CAD",
    currencyConfirmed: true,
    localPriceStatus: "local_price_verified",
    eligibleForLocalPriceRanking: true,
    packageQuantity: 2,
    packageUnit: "litres",
    calculatedUnitPrice: "$2.50",
  });
  const unverified = offer({
    id: "unverified",
    currencyCode: "CAD",
    currencyConfirmed: true,
    localPriceStatus: "provider_listing_only",
    eligibleForLocalPriceRanking: false,
    packageQuantity: 1,
    packageUnit: "litre",
    calculatedUnitPrice: "$1.00",
  });
  assert.equal(comparableUnitPrice(verified), 2.5);
  assert.equal(comparableUnitPrice(unverified), null);
  assert.equal(hasComparableUnitPrices([verified, unverified]), true);
  assert.deepEqual(
    filterAndSortProductOffers([unverified, verified], [], filters({ sort: "unit-price" }))
      .offers.map((entry) => entry.id),
    ["verified", "unverified"],
  );
});

test("retailer toggles and excluded-results expansion remain predictable", () => {
  const selected = updateRetailerFilter(["Walmart"], "Costco", true);
  assert.deepEqual(selected, ["Walmart", "Costco"]);
  assert.deepEqual(updateRetailerFilter(selected, "Walmart", false), ["Costco"]);
  assert.equal(shouldExpandExcludedResults(DEFAULT_PRODUCT_OFFER_FILTERS, 4), false);
  assert.equal(shouldExpandExcludedResults(filters({ delivery: "excluded" }), 0), false);
});

test("reset clears every selected sort and filter", () => {
  const selected = filters({
    sort: "price-desc",
    retailers: ["Walmart", "Costco"],
    minPrice: "5.00",
    maxPrice: "20",
    delivery: "canadian",
  });
  assert.equal(hasActiveOfferFilters(selected), true);
  const reset = resetProductOfferFilters();
  assert.deepEqual(reset, DEFAULT_PRODUCT_OFFER_FILTERS);
  assert.equal(hasActiveOfferFilters(reset), false);
});

test("no-match filters produce an empty listing set without changing the source arrays", () => {
  const source = [offer({ id: "only-result", retailer: "Walmart", listedPrice: "$5.00" })];
  const result = filterAndSortProductOffers(
    source,
    [],
    filters({ retailers: ["Costco"] }),
  );
  assert.deepEqual(result, { offers: [], excludedOffers: [] });
  assert.equal(source.length, 1);
});

test("invalid price ranges return no accidental matches", () => {
  const result = filterAndSortProductOffers(
    [offer()],
    [],
    filters({ minPrice: "20", maxPrice: "10" }),
  );
  assert.deepEqual(result, { offers: [], excludedOffers: [] });
});
