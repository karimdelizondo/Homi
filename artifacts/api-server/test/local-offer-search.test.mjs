import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { normalizeCalgaryOfferSearchInput } from "../src/lib/local-offer-search.ts";
import { SearchProductOffersBody } from "../../../lib/api-zod/src/generated/api.ts";

test("API contract allows an optional, well-formed Canadian postal hint", () => {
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
      postalCode: "not-a-postal-code",
    }).success,
    false,
  );
});

test("Calgary search input normalizes a provided postal code", () => {
  assert.equal(
    normalizeCalgaryOfferSearchInput(" Calgary ", "AB", "t2p 1j9"),
    "T2P1J9",
  );
  assert.equal(
    normalizeCalgaryOfferSearchInput("Calgary", "Alberta", undefined),
    null,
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
  assert.match(offerRoute, /searchesRemainingThisMonth:\s*Math\.max\(0,\s*100\s*-\s*used\)/);
  assert.match(offerRoute, /No automatic retry was made/);
  assert.doesNotMatch(offerRoute, /LOCAL_OFFER_SOURCE_UNAVAILABLE/);
});
