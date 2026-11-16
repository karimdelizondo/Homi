import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  LOCAL_OFFER_SEARCH_DISABLED_CODE,
  normalizeCalgaryOfferSearchInput,
  requireLocalOfferSource,
} from "../src/lib/local-offer-search.ts";
import { SearchProductOffersBody } from "../../../lib/api-zod/src/generated/api.ts";

test("API contract requires a well-formed Canadian postal code", () => {
  assert.equal(
    SearchProductOffersBody.safeParse({ city: "Calgary", province: "Alberta" }).success,
    false,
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
});

test("search input rejects another city and requires a postal code", () => {
  assert.throws(
    () => normalizeCalgaryOfferSearchInput("Edmonton", "Alberta", "T5J 0N3"),
    /Calgary, Alberta/,
  );
  assert.throws(
    () => normalizeCalgaryOfferSearchInput("Calgary", "Alberta", null),
    /postal code is required/,
  );
});

test("local offers remain disabled until a verified source is configured", () => {
  assert.throws(requireLocalOfferSource, new RegExp(LOCAL_OFFER_SEARCH_DISABLED_CODE));
});

test("the offer endpoint cannot reserve quota or call SerpApi while paused", async () => {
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
  assert.match(offerRoute, /requireLocalOfferSource\(\)/);
  assert.doesNotMatch(
    offerRoute,
    /homi_reserve_serpapi_search|searchSerpApiShopping|SERPAPI_API_KEY/,
  );
});
