import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHouseholdProductQuery,
  buildSerpApiSearchUrl,
  classifyProductOfferSearch,
  filterDisplayableOffers,
  filterRelevantOffers,
  normalizeSerpApiOffers,
  searchSerpApiShopping,
} from "../src/lib/serpapi.ts";

test("product search query contains only the inventory product name", () => {
  assert.equal(
    buildHouseholdProductQuery("  Tide   Pods  "),
    "Tide Pods",
  );
  assert.equal(buildHouseholdProductQuery("Toilet paper rolls"), "Toilet paper rolls");
});

test("delivery text must name Calgary or Alberta, including common destination phrases", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Retailer",
        price: "CA$12.00",
        product_link: "https://www.google.ca/shopping/product/delivers-calgary",
        delivery: "Delivers to Calgary",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Retailer",
        price: "CA$13.00",
        product_link: "https://www.google.ca/shopping/product/delivery-alberta",
        delivery: "Delivery available in Alberta",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Retailer",
        price: "CA$14.00",
        product_link: "https://www.google.ca/shopping/product/delivery-generic",
        delivery: "Free delivery",
      },
    ],
  }, "Toilet paper", "rolls");
  assert.deepEqual(
    filterDisplayableOffers(offers).map(offer => offer.productUrl),
    [
      "https://www.google.ca/shopping/product/delivers-calgary",
      "https://www.google.ca/shopping/product/delivery-alberta",
    ],
  );
});

test("search classification orders two delivery tiers and counts every dropped reason", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Online retailer",
        price: "CA$11.00",
        link: "https://unknown-retailer.example/toilet-tissue",
        delivery: "Ships across Canada",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Walmart",
        price: "CA$12.00",
        product_link: "https://www.google.ca/shopping/product/walmart",
        delivery: "Free delivery",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Costco",
        price: "CA$13.00",
        product_link: "https://www.google.ca/shopping/product/pickup",
        availability: "In-store pickup available today",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Amazon.com",
        price: "US$12.00",
        product_link: "https://www.google.ca/shopping/product/amazon-us",
        delivery: "Free delivery",
      },
      {
        title: "Cardboard toilet paper roll holder",
        source: "Walmart.ca",
        price: "CA$8.00",
        product_link: "https://www.google.ca/shopping/product/holder",
        delivery: "Ships to Calgary",
      },
      null,
    ],
  }, "Toilet paper", "rolls");

  const classified = classifyProductOfferSearch(offers, 6);
  assert.deepEqual(classified.offers.map(offer => offer.offerTier), [
    "calgary_delivery",
    "canadian_delivery",
  ]);
  assert.equal(classified.debug.rawResultCount, 6);
  assert.equal(classified.debug.normalizedResultCount, 5);
  assert.equal(classified.debug.tierOneCount, 1);
  assert.equal(classified.debug.tierTwoCount, 1);
  assert.equal(classified.debug.droppedCount, 4);
  assert.deepEqual(
    Object.fromEntries(classified.debug.droppedByReason.map(({ reason, count }) => [reason, count])),
    {
      pickup_only: 1,
      non_canadian: 1,
      irrelevant_product: 1,
      unreadable_result: 1,
    },
  );
});

test("both Google Shopping engines retain Canadian and Calgary localization", () => {
  for (const engine of ["google_shopping", "google_shopping_light"]) {
    const url = buildSerpApiSearchUrl("toilet tissue 12 pack 2 ply bathroom Canada", "test-only-key", engine);
    assert.equal(url.searchParams.get("engine"), engine);
    assert.equal(url.searchParams.get("google_domain"), "google.ca");
    assert.equal(url.searchParams.get("gl"), "ca");
    assert.equal(url.searchParams.get("hl"), "en");
    assert.equal(url.searchParams.get("location"), "Calgary, Alberta, Canada");
    assert.equal(url.searchParams.get("num"), "10");
  }
});

test("generic delivery from a Canadian retailer appears in tier two", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Walmart.ca",
        price: "CA$12.00",
        product_link: "https://www.google.ca/shopping/product/generic",
        availability: "In stock",
        delivery: "Free delivery",
      },
    ],
  }, "Toilet paper", "rolls");
  assert.equal(offers[0].localAvailabilityStatus, "online_delivery_unverified");
  assert.equal(filterDisplayableOffers(offers).length, 1);
  assert.equal(filterDisplayableOffers(offers)[0].offerTier, "canadian_delivery");
  assert.notEqual(offers[0].localAvailabilityStatus, "delivery_verified");
});

test("shipping and tag fields can carry delivery evidence", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Laundry pods 32 count",
        source: "Local online store",
        price: "CA$19.00",
        product_link: "https://www.google.ca/shopping/product/canada-shipping",
        shipping: "Ships Canada-wide",
      },
      {
        title: "Laundry pods 32 count",
        source: "Well.ca",
        price: "CA$20.00",
        product_link: "https://www.google.ca/shopping/product/well-tag",
        tag: "Free delivery",
      },
    ],
  }, "Laundry detergent", "pods");
  assert.deepEqual(
    filterDisplayableOffers(offers).map(offer => offer.offerTier),
    ["calgary_delivery", "canadian_delivery"],
  );
});

test("delivery listings stay visible when pickup is unavailable, but not when delivery is unavailable", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Online retailer",
        price: "CA$12.00",
        product_link: "https://www.google.ca/shopping/product/delivery-only",
        availability: "Pickup not available",
        delivery: "Ships to Alberta",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Online retailer",
        price: "CA$13.00",
        product_link: "https://www.google.ca/shopping/product/no-delivery",
        delivery: "Delivery not available",
      },
    ],
  }, "Toilet paper", "rolls");
  assert.deepEqual(offers.map(offer => offer.localAvailabilityStatus), [
    "delivery_verified",
    "not_available_locally",
  ]);
  assert.equal(filterDisplayableOffers(offers).length, 1);
});

test("SerpApi request errors are classified without exposing provider response data", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    JSON.stringify({ error: "Location is not supported" }),
    { status: 400, headers: { "content-type": "application/json" } },
  );
  try {
    await assert.rejects(
      searchSerpApiShopping("toilet tissue", "test-only-key", { location: "unsupported" }),
      error => error instanceof Error && error.message === "SERPAPI_REQUEST_ERROR",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("only qualifying delivery appears; pickup-only and unknown retailers are excluded", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Walmart.ca",
        price: "CA$12.00",
        product_link: "https://www.google.ca/shopping/product/pickup",
        availability: "In-store pickup available today",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Safeway",
        price: "CA$13.00",
        product_link: "https://www.google.ca/shopping/product/nearby",
        availability: "In stock nearby",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Unlisted retailer",
        price: "CA$11.00",
        product_link: "https://www.google.ca/shopping/product/alberta",
        delivery: "Ships to Alberta",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Online retailer",
        price: "CA$10.00",
        product_link: "https://www.google.ca/shopping/product/generic-delivery",
        delivery: "Free delivery",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Local retailer",
        price: "CA$9.00",
        product_link: "https://www.google.ca/shopping/product/unavailable",
        availability: "Pickup not available",
      },
    ],
  }, "Toilet paper", "rolls");

  assert.deepEqual(offers.map(offer => offer.offerTier), [
    "excluded",
    "excluded",
    "calgary_delivery",
    "excluded",
    "excluded",
  ]);
  assert.equal(offers[0].availability, "In-store pickup available today");
  assert.equal(offers[2].availability, "Ships to Alberta");
  const filtered = filterDisplayableOffers(filterRelevantOffers(offers, "Toilet paper"));
  assert.equal(filtered.length, 1);
  assert.deepEqual(filtered.map(offer => offer.offerTier), ["calgary_delivery"]);
  assert.equal(filtered[0].availability, "Ships to Alberta");
});

test("the previously observed French cardboard-tube result is excluded", () => {
  // Saved-result title fragment from the approved Light search; no new search is made.
  const savedOffTopic = {
    id: "saved-light-result",
    title: "HESESOH Lot de 50 tubes en carton, rouleaux de papier toilette vides",
    retailer: "Amazon Canada",
    listedPrice: "$50.52",
    packDetails: null,
    packageQuantity: null,
    packageUnit: null,
    packageType: "pack",
    calculatedUnitPrice: null,
    currencyCode: null,
    currencyConfirmed: false,
    providerDetails: [],
    availability: null,
    productUrl: "https://www.google.com/shopping/product/123?gl=ca",
    productUrlType: "google_shopping",
    localAvailabilityStatus: "coverage_unknown",
    localStorePresence: "unknown",
    localCoverageSource: null,
    localCoverageCheckedAt: null,
    localPriceStatus: "provider_listing_only",
    eligibleForLocalPriceRanking: false,
  };

  assert.deepEqual(filterRelevantOffers([savedOffTopic], "Toilet paper"), []);
});

test("toilet-paper accessories and craft materials are excluded", () => {
  const makeOffer = (id, title) => ({
    id,
    title,
    retailer: "Example Retailer",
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
    productUrl: "https://www.google.com/shopping/product/123?gl=ca",
    productUrlType: "google_shopping",
    localAvailabilityStatus: "coverage_unknown",
    localStorePresence: "unknown",
    localCoverageSource: null,
    localCoverageCheckedAt: null,
    localPriceStatus: "provider_listing_only",
    eligibleForLocalPriceRanking: false,
  });
  const irrelevant = [
    makeOffer("empty", "Empty toilet paper rolls for crafts"),
    makeOffer("holder", "Bathroom tissue holder"),
    makeOffer("dispenser", "Toilet paper dispenser"),
    makeOffer("tube", "Cardboard tubes for toilet paper rolls"),
  ];
  assert.deepEqual(filterRelevantOffers(irrelevant, "Toilet paper"), []);
});

test("relevant product listings retain only complete comparable offers", () => {
  const payload = {
    shopping_results: [
      {
        position: 1,
        title: "Cashmere 2-ply toilet tissue, 12 rolls",
        product_id: "product-1",
        product_link: "https://www.google.com/shopping/product/123?gl=ca",
        source: "Canadian Retailer",
        price: "CA$14.40",
        extracted_price: 14.4,
        product_size: "12 rolls",
      },
      {
        position: 2,
        title: "Cashmere 2-ply toilet tissue, 12 rolls",
        source: null,
        price: "CA$14.40",
      },
      {
        position: 3,
        title: "Toilet tissue holder",
        source: "Canadian Retailer",
        price: "CA$14.40",
        product_link: "https://www.google.com/shopping/product/456?gl=ca",
      },
    ],
  };

  const normalized = normalizeSerpApiOffers(payload, "Toilet paper", "rolls");
  const offers = filterRelevantOffers(normalized, "Toilet paper");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].title, "Cashmere 2-ply toilet tissue, 12 rolls");
  assert.equal(offers[0].retailer, "Canadian Retailer");
  assert.equal(offers[0].listedPrice, "CA$14.40");
  assert.equal(offers[0].packageQuantity, 12);
  assert.equal(offers[0].packageUnit, "rolls");
  assert.equal(offers[0].calculatedUnitPrice, "CA$1.20");
  assert.equal(offers[0].currencyCode, "CAD");
  assert.equal(offers[0].currencyConfirmed, true);
  assert.equal(offers[0].productUrlType, "google_shopping");
});

test("a pack count is not mistaken for rolls and ambiguous currency is not labeled CAD", () => {
  const normalized = normalizeSerpApiOffers({
    shopping_results: [{
      title: "DuraPlus 2-Ply Bathroom Tissue, 12 Pack",
      source: "Canadian Retailer",
      price: "$14.40",
      extracted_price: 14.4,
      product_link: "https://www.google.com/shopping/product/123?gl=ca",
    }],
  }, "Toilet paper", "rolls");
  assert.equal(normalized[0].packageQuantity, null);
  assert.equal(normalized[0].packageType, "pack");
  assert.equal(normalized[0].calculatedUnitPrice, null);
  assert.equal(normalized[0].currencyCode, null);
  assert.equal(normalized[0].currencyConfirmed, false);
  assert.equal(filterRelevantOffers(normalized, "Toilet paper").length, 1);
});

test("toilet-tissue sheet counts are never mistaken for roll counts", () => {
  const normalized = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Black & White Triple Roll 363 Sheets 2-Ply Bathroom Tissue",
        source: "Walmart.ca",
        price: "$8.76",
        extracted_price: 8.76,
        product_link: "https://www.google.ca/shopping/product/one",
      },
      {
        title: "Black & White, 12 Triple Roll, 363 Sheets 2-Ply Bathroom Tissue",
        source: "Walmart.ca",
        price: "$7.90",
        extracted_price: 7.9,
        product_link: "https://www.google.ca/shopping/product/two",
      },
    ],
  }, "Toilet paper", "rolls");

  assert.equal(normalized[0].packageQuantity, null);
  assert.equal(normalized[0].calculatedUnitPrice, null);
  const ambiguousCountOffer = filterRelevantOffers([normalized[0]], "Toilet paper");
  assert.equal(ambiguousCountOffer.length, 1);
  assert.equal(ambiguousCountOffer[0].packageQuantity, null);
  assert.equal(ambiguousCountOffer[0].calculatedUnitPrice, null);

  assert.equal(normalized[1].packageQuantity, 12);
  assert.equal(normalized[1].packageUnit, "rolls");
  assert.equal(normalized[1].packageType, "unknown");
  assert.equal(normalized[1].calculatedUnitPrice, "$0.66");
  assert.equal(filterRelevantOffers([normalized[1]], "Toilet paper").length, 1);
});

test("case and multi-pack titles preserve package type and count only explicit rolls", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Bathroom tissue case of 4 packs of 12 rolls",
        source: "Example Retailer",
        price: "CA$48.00",
        extracted_price: 48,
        product_link: "https://www.google.ca/shopping/product/case",
      },
      {
        title: "Toilet tissue 2 packs of 12 rolls",
        source: "Example Retailer",
        price: "CA$24.00",
        extracted_price: 24,
        product_link: "https://www.google.ca/shopping/product/multipack",
      },
    ],
  }, "Toilet paper", "rolls");

  assert.equal(offers[0].packageType, "case");
  assert.equal(offers[0].packageQuantity, 48);
  assert.equal(offers[0].calculatedUnitPrice, "CA$1.00");
  assert.equal(offers[1].packageType, "pack");
  assert.equal(offers[1].packageQuantity, 24);
  assert.equal(offers[1].calculatedUnitPrice, "CA$1.00");
});
