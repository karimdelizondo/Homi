import type { ProductOffer } from "@workspace/api-client-react";

export type OfferPriceSource = "confirmed_cad_listing" | "unconfirmed_listing" | "manual";

export function parseCadCents(value: string): number | null {
  const normalized = value.trim().replace(/[$\s]/g, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function parseProviderListedAmountCents(value: string | null): number | null {
  if (!value) return null;
  if (/\b(?:from|starting at|each|per)\b|[–—]/i.test(value)) return null;
  if (/\d[\d,.]*\s*-\s*(?:[$€£]\s*)?\d/i.test(value)) return null;

  const numericAmount = value
    .trim()
    .replace(/^(?:CA\$|C\$|US\$|CAD\s*\$?|USD\s*\$?|EUR\s*|GBP\s*|[$€£])\s*/i, "")
    .replace(/\s*(?:CAD|USD|EUR|GBP)$/i, "");
  return parseCadCents(numericAmount);
}

export function getOfferPricePrefill(
  offer: Pick<ProductOffer, "listedPrice" | "currencyCode" | "currencyConfirmed">,
): { value: string; source: OfferPriceSource } {
  const cents = parseProviderListedAmountCents(offer.listedPrice);
  if (cents === null) return { value: "", source: "manual" };

  return {
    value: (cents / 100).toFixed(2),
    source: offer.currencyConfirmed && offer.currencyCode === "CAD"
      ? "confirmed_cad_listing"
      : "unconfirmed_listing",
  };
}
