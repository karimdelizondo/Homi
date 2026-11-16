import type { ProductOfferResult } from "./serpapi";

export const RETAILER_COVERAGE_CHECKED_AT = "2026-11-16T00:00:00.000Z";
const COVERAGE_MAX_AGE_DAYS = 90;

const CALGARY_RETAILERS = [
  {
    match: /\bwalmart\b/i,
    localStorePresence: "confirmed" as const,
    localAvailabilityStatus: "local_store_availability_unverified" as const,
    localCoverageSource: "https://www.walmart.ca/en/stores-near-me/calgary-alberta-5726",
  },
  {
    match: /\brona\b/i,
    localStorePresence: "confirmed" as const,
    localAvailabilityStatus: "local_store_availability_unverified" as const,
    localCoverageSource: "https://www.rona.ca/en/store/alberta/calgary/rona-calgary-bowness-66120",
  },
  {
    match: /\bstaples\b/i,
    localStorePresence: "confirmed" as const,
    localAvailabilityStatus: "local_store_availability_unverified" as const,
    localCoverageSource: "https://stores.staples.ca/ab/calgary",
  },
  {
    match: /\bfood\s*basics?\b/i,
    localStorePresence: "not_listed" as const,
    localAvailabilityStatus: "online_delivery_unverified" as const,
    localCoverageSource: "https://www.foodbasics.ca/find-shopping-store",
  },
];

function isCalgary(city: string, province: string): boolean {
  return city.trim().toLowerCase() === "calgary" &&
    /^(?:ab|alberta)$/i.test(province.trim());
}

function coverageIsCurrent(now: Date): boolean {
  const checkedAt = Date.parse(RETAILER_COVERAGE_CHECKED_AT);
  return now.getTime() - checkedAt <= COVERAGE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Static records confirm retailer store presence only. They never establish
 * product stock, pickup eligibility, delivery eligibility, local price, or
 * currency. Those require product- and location-specific retailer evidence.
 */
export function classifyRetailerCoverage(
  offers: ProductOfferResult[],
  city: string,
  province: string,
  now = new Date(),
): ProductOfferResult[] {
  if (!isCalgary(city, province) || !coverageIsCurrent(now)) {
    return offers.map(offer => ({
      ...offer,
      localAvailabilityStatus: "coverage_unknown",
      localStorePresence: "unknown",
      localCoverageSource: null,
      localCoverageCheckedAt: null,
      localPriceStatus: "provider_listing_only",
      eligibleForLocalPriceRanking: false,
    }));
  }

  return offers.map(offer => {
    const retailer = CALGARY_RETAILERS.find(entry => entry.match.test(offer.retailer ?? ""));
    let localAvailabilityStatus: ProductOfferResult["localAvailabilityStatus"] = "online_delivery_unverified";
    let localStorePresence: ProductOfferResult["localStorePresence"] = "unknown";
    let localCoverageSource: string | null = null;
    let localCoverageCheckedAt: string | null = null;

    if (retailer) {
      localAvailabilityStatus = retailer.localAvailabilityStatus;
      localStorePresence = retailer.localStorePresence;
      localCoverageSource = retailer.localCoverageSource;
      localCoverageCheckedAt = RETAILER_COVERAGE_CHECKED_AT;
    } else if (!/\bamazon\b/i.test(offer.retailer ?? "")) {
      localAvailabilityStatus = "coverage_unknown";
    }

    // No available provider evidence confirms product-specific fulfillment,
    // local price, and CAD currency together, so nothing is locally rankable.
    const localPriceStatus = "provider_listing_only" as const;
    const eligibleForLocalPriceRanking = false;

    return {
      ...offer,
      localAvailabilityStatus,
      localStorePresence,
      localCoverageSource,
      localCoverageCheckedAt,
      localPriceStatus,
      eligibleForLocalPriceRanking,
    };
  });
}
