import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { getOfferPricePrefill, parseProviderListedAmountCents } from "../src/lib/purchase-offer-price";

const dialog = readFileSync(new URL("../src/components/product-offers-dialog.tsx", import.meta.url), "utf8");

test("prefills a readable CAD listing without changing its listing-price basis", () => {
  assert.deepEqual(getOfferPricePrefill({
    listedPrice: "CA$ 8.99",
    currencyCode: "CAD",
    currencyConfirmed: true,
  }), { value: "8.99", source: "confirmed_cad_listing" });
});

test("prefills readable amounts with unknown currency but marks them as unconfirmed", () => {
  assert.deepEqual(getOfferPricePrefill({
    listedPrice: "$12.49",
    currencyCode: null,
    currencyConfirmed: false,
  }), { value: "12.49", source: "unconfirmed_listing" });
});

test("does not convert a confirmed non-CAD amount when pre-filling", () => {
  assert.deepEqual(getOfferPricePrefill({
    listedPrice: "US$ 9.99",
    currencyCode: "USD",
    currencyConfirmed: true,
  }), { value: "9.99", source: "unconfirmed_listing" });
});

test("does not invent a value for missing, ranged, or non-numeric listings", () => {
  assert.equal(parseProviderListedAmountCents(null), null);
  assert.equal(parseProviderListedAmountCents("From $4.99"), null);
  assert.equal(parseProviderListedAmountCents("$4.99–$6.99"), null);
  assert.equal(parseProviderListedAmountCents("Price varies"), null);
  assert.deepEqual(getOfferPricePrefill({
    listedPrice: "$4.99 - $6.99",
    currencyCode: "CAD",
    currencyConfirmed: true,
  }), { value: "", source: "manual" });
});

test("requires explicit acceptance before an unconfirmed amount can be submitted", () => {
  assert.match(dialog, /needsUnconfirmedPriceAcceptance && !unconfirmedPriceAccepted/);
  assert.match(dialog, /checkbox-confirm-unconfirmed-price/);
  assert.match(dialog, /No conversion is applied/);
});
