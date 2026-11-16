import assert from "node:assert/strict";
import test from "node:test";
import { classifyRetailerCoverage } from "../src/lib/retailer-coverage.ts";
import { filterRelevantOffers, normalizeSerpApiOffers } from "../src/lib/serpapi.ts";

function savedCalgaryOffers() {
  const normalized = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Selection papier hygiénique double 12 rouleaux",
        source: "foodbasics.ca",
        price: "$6.99",
        extracted_price: 6.99,
        product_link: "https://www.google.ca/shopping/product/food-basics",
      },
      {
        title: "Black & White 12 Triple Roll Bathroom Tissue",
        source: "Walmart.ca",
        price: "$7.90",
        extracted_price: 7.9,
        product_link: "https://www.google.ca/shopping/product/walmart",
      },
      {
        title: "Cashmere 2-ply Bathroom Tissue 12 Triple Rolls",
        source: "RONA",
        price: "$17.99",
        extracted_price: 17.99,
        product_link: "https://www.google.ca/shopping/product/rona",
      },
      {
        title: "DuraPlus Mini Jumbo Bathroom Tissue 12 Rolls",
        source: "Staples Canada",
        price: "$47.99",
        extracted_price: 47.99,
        product_link: "https://www.google.ca/shopping/product/staples",
      },
      {
        title: "Cashmere bathroom tissue 12 rolls",
        source: "Amazon CA",
        price: "$32.88",
        extracted_price: 32.88,
        product_link: "https://www.google.ca/shopping/product/amazon",
      },
    ],
  }, "Toilet paper", "rolls");
  return filterRelevantOffers(normalized, "Toilet paper");
}

test("saved Calgary results distinguish local store presence from item availability", () => {
  const offers = classifyRetailerCoverage(
    savedCalgaryOffers(),
    "Calgary",
    "Alberta",
    new Date("2026-11-16T12:00:00.000Z"),
  );
  const byRetailer = new Map(offers.map(offer => [offer.retailer, offer]));

  for (const retailer of ["Walmart.ca", "RONA", "Staples Canada"]) {
    const offer = byRetailer.get(retailer);
    assert.equal(offer.localStorePresence, "confirmed");
    assert.equal(offer.localAvailabilityStatus, "local_store_availability_unverified");
    assert.equal(offer.eligibleForLocalPriceRanking, false);
    assert.ok(offer.localCoverageSource.startsWith("https://"));
  }

  const foodBasics = byRetailer.get("foodbasics.ca");
  assert.equal(foodBasics.localStorePresence, "not_listed");
  assert.equal(foodBasics.localAvailabilityStatus, "online_delivery_unverified");
  assert.equal(foodBasics.eligibleForLocalPriceRanking, false);

  const amazon = byRetailer.get("Amazon CA");
  assert.equal(amazon.localAvailabilityStatus, "online_delivery_unverified");
  assert.equal(amazon.eligibleForLocalPriceRanking, false);
});

test("unlisted cities and stale coverage data cannot create local retailer claims", () => {
  const offers = savedCalgaryOffers();
  const unsupportedCity = classifyRetailerCoverage(offers, "Edmonton", "Alberta", new Date("2026-11-16T12:00:00.000Z"));
  assert.ok(unsupportedCity.every(offer =>
    offer.localAvailabilityStatus === "coverage_unknown" &&
    offer.localStorePresence === "unknown" &&
    !offer.eligibleForLocalPriceRanking));

  const stale = classifyRetailerCoverage(offers, "Calgary", "AB", new Date("2027-03-01T00:00:00.000Z"));
  assert.ok(stale.every(offer =>
    offer.localAvailabilityStatus === "coverage_unknown" &&
    offer.localCoverageSource === null &&
    !offer.eligibleForLocalPriceRanking));
});

test("localized provider listings never imply verified pickup or delivery", () => {
  const providerListing = savedCalgaryOffers()[1];
  providerListing.availability = "Get it today";
  const [offer] = classifyRetailerCoverage(
    [providerListing],
    "Calgary",
    "AB",
    new Date("2026-11-16T12:00:00.000Z"),
  );
  assert.equal(offer.localAvailabilityStatus, "local_store_availability_unverified");
  assert.equal(offer.localPriceStatus, "provider_listing_only");
  assert.equal(offer.eligibleForLocalPriceRanking, false);
});

test("explicit CAD alone does not make an unverified local offer rankable", () => {
  const [walmart] = normalizeSerpApiOffers({
    shopping_results: [{
      title: "Cashmere toilet tissue 12 rolls",
      source: "Walmart.ca",
      price: "CA$12.00",
      extracted_price: 12,
      product_link: "https://www.google.ca/shopping/product/walmart-cad",
    }],
  }, "Toilet paper", "rolls");
  const [offer] = classifyRetailerCoverage(
    [walmart],
    "Calgary",
    "AB",
    new Date("2026-11-16T12:00:00.000Z"),
  );

  assert.equal(offer.currencyCode, "CAD");
  assert.equal(offer.currencyConfirmed, true);
  assert.equal(offer.localAvailabilityStatus, "local_store_availability_unverified");
  assert.equal(offer.localPriceStatus, "provider_listing_only");
  assert.equal(offer.eligibleForLocalPriceRanking, false);
});
