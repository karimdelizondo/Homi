import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createCalgaryPostalGeocoder,
  createProductOfferSearchCache,
  normalizeCalgaryOfferSearchInput,
} from "../src/lib/local-offer-search.ts";
import {
  classifyProductOfferSearch,
  normalizeSerpApiOffers,
} from "../src/lib/serpapi.ts";
import {
  SearchProductOffersBody,
  SearchProductOffersResponse,
} from "../../../lib/api-zod/src/generated/api.ts";

test("API contract accepts an optional well-formed Canadian postal code", () => {
  assert.equal(
    SearchProductOffersBody.safeParse({ city: "Calgary", province: "Alberta" }).success,
    true,
  );
  assert.equal(
    SearchProductOffersBody.safeParse({
      city: "Calgary",
      province: "Alberta",
      postalCode: "T2P 1J9",
    }).success,
    true,
  );
  assert.equal(
    SearchProductOffersBody.safeParse({
      city: "Calgary",
      province: "Alberta",
      postalCode: "t2p1j9",
    }).success,
    true,
  );
  assert.equal(
    SearchProductOffersBody.safeParse({
      city: "Calgary",
      province: "Alberta",
      postalCode: "not-a-postal-code",
    }).success,
    false,
  );
  assert.equal(
    SearchProductOffersBody.safeParse({
      city: "Calgary",
      province: "Alberta",
      postalCode: "T4P 1J9",
    }).success,
    true,
  );
});

test("Calgary search input validates FSAs and normalizes the postal code", () => {
  assert.equal(normalizeCalgaryOfferSearchInput("Calgary", "Alberta", ""), null);
  assert.equal(normalizeCalgaryOfferSearchInput("Calgary", "Alberta", null), null);
  assert.equal(
    normalizeCalgaryOfferSearchInput(" Calgary ", "AB", "t2p 1j9"),
    "T2P 1J9",
  );
  assert.equal(normalizeCalgaryOfferSearchInput("Calgary", "Alberta", "t3h0a1"), "T3H 0A1");
  assert.equal(normalizeCalgaryOfferSearchInput("Calgary", "Alberta", "T1Y 1A1"), "T1Y 1A1");
  assert.throws(
    () => normalizeCalgaryOfferSearchInput("Calgary", "Alberta", "T4P 1J9"),
    /beginning with T1, T2, or T3/,
  );
  assert.throws(
    () => normalizeCalgaryOfferSearchInput("Calgary", "Alberta", "T2X-1A1"),
    /valid Calgary postal code/,
  );
});

test("search input rejects another city", () => {
  assert.throws(
    () => normalizeCalgaryOfferSearchInput("Edmonton", "Alberta", "T5J 0N3"),
    /Calgary, Alberta/,
  );
});

test("the offer endpoint reserves the monthly cap before one SerpApi call", async () => {
  const routeSource = await readFile(
    new URL("../src/routes/homi.ts", import.meta.url),
    "utf8",
  );
  const routeStart = routeSource.indexOf(
    'router.post("/households/:householdId/inventory/:itemId/offers/search"',
  );
  const routeEnd = routeSource.indexOf(
    'router.get("/households/:householdId/activity"',
    routeStart,
  );
  assert.notEqual(routeStart, -1);
  assert.notEqual(routeEnd, -1);
  const offerRoute = routeSource.slice(routeStart, routeEnd);
  const reserveIndex = offerRoute.indexOf('"homi_reserve_serpapi_search"');
  const searchIndex = offerRoute.indexOf("searchSerpApiShopping");
  assert.ok(reserveIndex >= 0);
  assert.ok(searchIndex > reserveIndex);
  assert.ok(offerRoute.indexOf("normalizeCalgaryOfferSearchInput") < reserveIndex);
  assert.doesNotMatch(offerRoute, /geocodeCalgaryPostalCode/);
  assert.match(offerRoute, /const query = buildHouseholdProductQuery\(item\.name\)/);
  assert.match(offerRoute, /offers-v3\|/);
  assert.match(offerRoute, /const searchLocation = "Calgary, Alberta, Canada"/);
  assert.doesNotMatch(offerRoute, /const searchLocation = `\$\{postalCode\}/);
  assert.match(offerRoute, /tierOneCount/);
  assert.match(offerRoute, /tierTwoCount/);
  assert.match(offerRoute, /droppedByReason/);
  assert.match(offerRoute, /value\.offers\.length > 0/);
  assert.match(offerRoute, /postalCodeUsed:\s*postalCode !== null/);
  assert.match(offerRoute, /const cacheKey = `offers-v3\|\$\{searchLocation\.toLowerCase\(\)\}/);
  assert.doesNotMatch(offerRoute, /geocodeCalgaryPostalCode/);
  assert.match(offerRoute, /searchesRemainingThisMonth:\s*Math\.max\(0,\s*100\s*-\s*used\)/);
  assert.match(offerRoute, /No automatic retry was made/);
  assert.doesNotMatch(offerRoute, /LOCAL_OFFER_SOURCE_UNAVAILABLE/);
});

test("Nominatim geocoding verifies Calgary and caches postal results in memory", async () => {
  let calls = 0;
  const geocode = createCalgaryPostalGeocoder({
    wait: async () => {},
    fetcher: async (input) => {
      calls += 1;
      const url = new URL(String(input));
      assert.equal(url.searchParams.get("postalcode"), "T2X 1A1");
      assert.equal(url.searchParams.get("city"), "Calgary");
      return new Response(JSON.stringify([{
        lat: "51.04",
        lon: "-114.07",
        address: { country_code: "ca", city: "Calgary", postcode: "T2X 1A1" },
      }]), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  assert.deepEqual(await geocode("T2X 1A1"), { latitude: 51.04, longitude: -114.07 });
  assert.deepEqual(await geocode("T2X 1A1"), { latitude: 51.04, longitude: -114.07 });
  assert.equal(calls, 1);
});

test("the three requested Calgary postal examples pass geocoding validation", async () => {
  const lookedUp = [];
  const geocode = createCalgaryPostalGeocoder({
    wait: async () => {},
    fetcher: async (input) => {
      const url = new URL(String(input));
      const postalCode = url.searchParams.get("postalcode");
      lookedUp.push(postalCode);
      return new Response(JSON.stringify([{
        lat: "51.04",
        lon: "-114.07",
        address: { country_code: "ca", city: "Calgary", postcode: postalCode },
      }]), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  for (const postalCode of ["T2P 1J9", "T3H 0A1", "T1Y 1A1"]) {
    assert.deepEqual(await geocode(postalCode), { latitude: 51.04, longitude: -114.07 });
  }
  assert.deepEqual(lookedUp, ["T2P 1J9", "T3H 0A1", "T1Y 1A1"]);
});

test("geocoding fails closed for postal codes outside Calgary", async () => {
  const geocode = createCalgaryPostalGeocoder({
    wait: async () => {},
    fetcher: async () => new Response(JSON.stringify([{
      lat: "53.55",
      lon: "-113.49",
      address: { country_code: "ca", city: "Edmonton", postcode: "T2X 1A1" },
    }]), { status: 200, headers: { "content-type": "application/json" } }),
  });
  await assert.rejects(geocode("T2X 1A1"), /LOCAL_POSTAL_CODE_NOT_FOUND/);
});

test("identical product searches are coalesced and cached for the configured period", async () => {
  let now = 100;
  let calls = 0;
  const getOrLoad = createProductOfferSearchCache({ now: () => now, ttlMs: 100 });
  const load = async () => {
    calls += 1;
    await Promise.resolve();
    return ["provider result"];
  };
  const [first, concurrent] = await Promise.all([
    getOrLoad("T2X 1A1|toilet tissue", load),
    getOrLoad("T2X 1A1|toilet tissue", load),
  ]);
  assert.equal(calls, 1);
  assert.equal(first.cacheHit, false);
  assert.equal(concurrent.cacheHit, false);
  assert.equal((await getOrLoad("T2X 1A1|toilet tissue", load)).cacheHit, true);
  now += 101;
  assert.equal((await getOrLoad("T2X 1A1|toilet tissue", load)).cacheHit, false);
  assert.equal(calls, 2);
});

test("empty and filtered-to-zero search results are not cached", async () => {
  let calls = 0;
  const getOrLoad = createProductOfferSearchCache({ now: () => 100, ttlMs: 100 });
  const emptyLoad = async () => {
    calls += 1;
    return { offers: [] };
  };

  await getOrLoad("empty", emptyLoad, value => value.offers.length > 0);
  await getOrLoad("empty", emptyLoad, value => value.offers.length > 0);
  assert.equal(calls, 2);

  const nonEmptyLoad = async () => {
    calls += 1;
    return { offers: ["tier one"] };
  };
  await getOrLoad("non-empty", nonEmptyLoad, value => value.offers.length > 0);
  await getOrLoad("non-empty", nonEmptyLoad, value => value.offers.length > 0);
  assert.equal(calls, 3);
});

test("the dialog shows delivery tiers, diagnostics, excluded results, and optional postal guidance", async () => {
  const dialogSource = await readFile(
    new URL("../../homi/src/components/product-offers-dialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(dialogSource, /Calgary postal code \(optional\)/);
  assert.match(dialogSource, /\.\.\.\(hasPostalCode \? \{ postalCode: normalizedPostalCode \} : \{\}\)/);
  assert.match(dialogSource, /Tier 1 · Calgary, Alberta, or Canada-wide delivery/);
  assert.match(dialogSource, /Tier 2 · Canadian retailer delivery/);
  assert.match(dialogSource, /Show all results anyway/);
  assert.match(dialogSource, /Show search diagnostics/);
  assert.match(dialogSource, /Postal code is optional\. Results are for Calgary delivery; confirm exact availability with the retailer\./);
  assert.doesNotMatch(dialogSource, /Provider-reported local pickup or stock/);
});

test("cached search responses explicitly omit a stale monthly-quota count", () => {
  assert.equal(
    SearchProductOffersResponse.safeParse({
      query: "toilet tissue",
      location: "Calgary, Alberta, Canada",
      postalCodeUsed: true,
      searchedAt: "2026-11-19T12:00:00.000Z",
      cacheHit: true,
      searchesRemainingThisMonth: null,
      offers: [],
      excludedOffers: [],
      debug: {
        rawResultCount: 0,
        normalizedResultCount: 0,
        tierOneCount: 0,
        tierTwoCount: 0,
        droppedCount: 0,
        droppedByReason: [],
      },
    }).success,
    true,
  );
});

test("tiered offer search envelope validates with displayed and excluded listings", () => {
  const offers = normalizeSerpApiOffers({
    shopping_results: [
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Walmart",
        price: "CA$12.00",
        product_link: "https://www.google.ca/shopping/product/walmart",
        delivery: "Free delivery",
      },
      {
        title: "Cashmere toilet tissue 12 rolls",
        source: "Unknown retailer",
        price: "CA$13.00",
        product_link: "https://www.google.ca/shopping/product/unknown",
        availability: "In-store pickup available today",
      },
    ],
  }, "Toilet paper", "rolls");
  const classified = classifyProductOfferSearch(offers, 2);
  assert.equal(
    SearchProductOffersResponse.safeParse({
      query: "Toilet paper",
      location: "Calgary, Alberta, Canada",
      postalCodeUsed: false,
      searchedAt: "2026-11-20T12:00:00.000Z",
      cacheHit: false,
      searchesRemainingThisMonth: 99,
      ...classified,
    }).success,
    true,
  );
});
