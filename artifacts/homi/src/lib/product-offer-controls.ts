import type { ProductOffer } from "@workspace/api-client-react";

export type OfferSort =
  | "relevance"
  | "price-asc"
  | "price-desc"
  | "unit-price";

export type OfferDeliveryFilter =
  | "all"
  | "calgary"
  | "canadian"
  | "excluded";

export type ProductOfferFilters = {
  sort: OfferSort;
  retailers: string[];
  minPrice: string;
  maxPrice: string;
  delivery: OfferDeliveryFilter;
};

export type FilteredProductOffers = {
  offers: ProductOffer[];
  excludedOffers: ProductOffer[];
};

export const DEFAULT_PRODUCT_OFFER_FILTERS: ProductOfferFilters = {
  sort: "relevance",
  retailers: [],
  minPrice: "",
  maxPrice: "",
  delivery: "all",
};

export function resetProductOfferFilters(): ProductOfferFilters {
  return { ...DEFAULT_PRODUCT_OFFER_FILTERS, retailers: [] };
}

/** Read the numeric amount only; this deliberately does not infer a currency. */
export function listedPriceAmount(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(
    /^\s*(?:(?:CA|US|AU|NZ)\s*\$|[$€£])?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(?:CAD|USD|EUR|GBP)?\s*$/i,
  );
  if (!match) return null;
  const amount = Number(match[1]!.replace(/,/g, ""));
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function inputPriceAmount(value: string): number | null {
  if (value.trim() === "") return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/**
 * A unit-price comparison is enabled only when Homi has an explicitly
 * comparable CAD amount and the provider marked its local price as verified.
 */
export function comparableUnitPrice(offer: ProductOffer): number | null {
  if (
    !offer.currencyConfirmed
    || offer.currencyCode !== "CAD"
    || offer.localPriceStatus !== "local_price_verified"
    || !offer.eligibleForLocalPriceRanking
    || offer.packageQuantity === null
    || offer.packageQuantity <= 0
    || !offer.packageUnit
  ) return null;
  return listedPriceAmount(offer.calculatedUnitPrice);
}

export function hasComparableUnitPrices(offers: ProductOffer[]): boolean {
  return offers.some((offer) => comparableUnitPrice(offer) !== null);
}

/** The current ProductOffer API has no genuine customer-rating field. */
export function hasCustomerRatings(_offers: ProductOffer[]): boolean {
  return false;
}

export function updateRetailerFilter(
  selected: string[],
  retailer: string,
  checked: boolean,
): string[] {
  if (checked) return selected.includes(retailer) ? selected : [...selected, retailer];
  return selected.filter((value) => value !== retailer);
}

export function hasActiveOfferFilters(filters: ProductOfferFilters): boolean {
  return filters.sort !== "relevance"
    || filters.retailers.length > 0
    || filters.minPrice.trim() !== ""
    || filters.maxPrice.trim() !== ""
    || filters.delivery !== "all";
}

export function shouldExpandExcludedResults(
  filters: ProductOfferFilters,
  matchingExcludedCount: number,
): boolean {
  return filters.delivery === "excluded" && matchingExcludedCount > 0;
}

function matchesDeliveryFilter(
  offer: ProductOffer,
  delivery: OfferDeliveryFilter,
): boolean {
  if (delivery === "all") return true;
  if (delivery === "calgary") return offer.offerTier === "calgary_delivery";
  if (delivery === "canadian") return offer.offerTier === "canadian_delivery";
  return offer.offerTier === "excluded";
}

function compareOffers(
  first: ProductOffer,
  second: ProductOffer,
  sort: ProductOfferFilters["sort"],
): number {
  if (sort === "relevance") return 0;
  const firstValue = sort === "unit-price"
    ? comparableUnitPrice(first)
    : listedPriceAmount(first.listedPrice);
  const secondValue = sort === "unit-price"
    ? comparableUnitPrice(second)
    : listedPriceAmount(second.listedPrice);

  // Offers without a usable amount remain visible, after priced offers.
  if (firstValue === null) return secondValue === null ? 0 : 1;
  if (secondValue === null) return -1;
  const direction = sort === "price-desc" ? -1 : 1;
  return (firstValue - secondValue) * direction;
}

/**
 * Filters and sorts every provider listing, including the excluded list that
 * the dialog keeps collapsed under “Show all results anyway”.
 */
export function filterAndSortProductOffers(
  offers: ProductOffer[],
  excludedOffers: ProductOffer[],
  filters: ProductOfferFilters,
): FilteredProductOffers {
  const minPrice = inputPriceAmount(filters.minPrice);
  const maxPrice = inputPriceAmount(filters.maxPrice);
  const invalidRange = filters.minPrice.trim() !== "" && minPrice === null
    || filters.maxPrice.trim() !== "" && maxPrice === null
    || minPrice !== null && maxPrice !== null && minPrice > maxPrice;
  if (invalidRange) return { offers: [], excludedOffers: [] };

  const selectedRetailers = new Set(filters.retailers);
  const all = [
    ...offers.map((offer, index) => ({ offer, excluded: false, index })),
    ...excludedOffers.map((offer, index) => ({ offer, excluded: true, index: offers.length + index })),
  ].filter(({ offer }) => {
    if (selectedRetailers.size > 0 && (!offer.retailer || !selectedRetailers.has(offer.retailer))) {
      return false;
    }
    if (!matchesDeliveryFilter(offer, filters.delivery)) return false;

    if (minPrice !== null || maxPrice !== null) {
      const amount = listedPriceAmount(offer.listedPrice);
      if (amount === null || (minPrice !== null && amount < minPrice) || (maxPrice !== null && amount > maxPrice)) {
        return false;
      }
    }
    return true;
  });

  if (filters.sort !== "relevance") {
    all.sort((a, b) => compareOffers(a.offer, b.offer, filters.sort) || a.index - b.index);
  }
  return {
    offers: all.filter((entry) => !entry.excluded).map((entry) => entry.offer),
    excludedOffers: all.filter((entry) => entry.excluded).map((entry) => entry.offer),
  };
}
