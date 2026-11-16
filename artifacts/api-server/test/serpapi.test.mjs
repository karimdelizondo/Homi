import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHouseholdProductQuery,
  buildSerpApiSearchUrl,
  filterRelevantOffers,
  normalizeSerpApiOffers,
} from "../src/lib/serpapi.ts";

test("toilet-paper searches use a specific Canadian consumable query", () => {
  assert.equal(
    buildHouseholdProductQuery("Toilet paper", "rolls"),
    "toilet tissue 12 pack 2 ply bathroom Canada",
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
    calculatedUnitPrice: null,
    providerDetails: [],
    availability: null,
    productUrl: "https://www.google.com/shopping/product/123?gl=ca",
    productUrlType: "google_shopping",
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
    calculatedUnitPrice: null,
    providerDetails: [],
    availability: null,
    productUrl: "https://www.google.com/shopping/product/123?gl=ca",
    productUrlType: "google_shopping",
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
  assert.equal(offers[0].productUrlType, "google_shopping");
});

test("unit prices are omitted when the listing does not state package quantity", () => {
  const normalized = normalizeSerpApiOffers({
    shopping_results: [{
      title: "Toilet tissue",
      source: "Canadian Retailer",
      price: "CA$14.40",
      extracted_price: 14.4,
      product_link: "https://www.google.com/shopping/product/123?gl=ca",
    }],
  }, "Toilet paper", "rolls");
  assert.equal(normalized[0].packageQuantity, null);
  assert.equal(normalized[0].calculatedUnitPrice, null);
  assert.deepEqual(filterRelevantOffers(normalized, "Toilet paper"), []);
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
  assert.deepEqual(filterRelevantOffers([normalized[0]], "Toilet paper"), []);

  assert.equal(normalized[1].packageQuantity, 12);
  assert.equal(normalized[1].packageUnit, "rolls");
  assert.equal(normalized[1].calculatedUnitPrice, "$0.66");
  assert.equal(filterRelevantOffers([normalized[1]], "Toilet paper").length, 1);
});
