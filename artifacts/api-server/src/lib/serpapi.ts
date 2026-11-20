type SerpResult = Record<string, unknown>;

export type ProductOfferResult = {
  id: string;
  title: string;
  retailer: string | null;
  listedPrice: string | null;
  packDetails: string | null;
  packageQuantity: number | null;
  packageUnit: string | null;
  packageType: "pack" | "case" | "unknown";
  calculatedUnitPrice: string | null;
  currencyCode: "CAD" | "USD" | "EUR" | "GBP" | null;
  currencyConfirmed: boolean;
  providerDetails: string[];
  availability: string | null;
  productUrl: string | null;
  productUrlType: "google_shopping" | "retailer" | null;
  localAvailabilityStatus:
    | "pickup_verified"
    | "delivery_verified"
    | "local_store_availability_unverified"
    | "online_delivery_unverified"
    | "not_available_locally"
    | "coverage_unknown";
  localStorePresence: "confirmed" | "not_listed" | "unknown";
  localCoverageSource: string | null;
  localCoverageCheckedAt: string | null;
  localPriceStatus: "provider_listing_only" | "local_price_verified";
  eligibleForLocalPriceRanking: boolean;
  offerTier: "calgary_delivery" | "canadian_delivery" | "excluded";
  exclusionReason:
    | "pickup_only"
    | "delivery_unavailable"
    | "non_canadian"
    | "retailer_not_confirmed_canadian"
    | "no_delivery_evidence"
    | "irrelevant_product"
    | "incomplete_listing"
    | null;
};

export type ProductOfferDropReason = NonNullable<ProductOfferResult["exclusionReason"]> | "unreadable_result" | "result_limit";

export type ProductOfferSearchDetails = {
  rawResultCount: number;
  offers: ProductOfferResult[];
};

export type ProductOfferSearchClassification = {
  offers: ProductOfferResult[];
  excludedOffers: ProductOfferResult[];
  debug: {
    rawResultCount: number;
    normalizedResultCount: number;
    tierOneCount: number;
    tierTwoCount: number;
    droppedCount: number;
    droppedByReason: { reason: ProductOfferDropReason; count: number }[];
  };
};

export type SerpApiShoppingEngine = "google_shopping" | "google_shopping_light";

type ProductCategory = "toilet_paper" | "paper_towels" | "dish_soap" | "laundry_detergent" | "trash_bags" | "generic";

function providerText(value: unknown, maxLength = 320): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const valueText = String(value).replace(/\s+/g, " ").trim().slice(0, maxLength);
  return valueText || null;
}

function httpsLink(value: unknown): string | null {
  const text = providerText(value, 2048);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function productCategory(itemName: string): ProductCategory {
  const name = itemName.toLowerCase();
  if (/\b(?:holder|dispenser|stand)\b/.test(name)) return "generic";
  if (/\b(toilet\s*(?:paper|tissue|rolls?)|bath(?:room)?\s*tissue|papier toilette|papier hygi[eé]nique)\b/.test(name)) {
    return "toilet_paper";
  }
  if (/\b(paper towels?|kitchen towels?|essuie-tout)\b/.test(name)) return "paper_towels";
  if (/\b(dish soap|dishwashing liquid|dish detergent|liquid dish soap)\b/.test(name)) return "dish_soap";
  if (/\b(laundry detergent|washing detergent|laundry pods|laundry soap)\b/.test(name)) return "laundry_detergent";
  if (/\b(trash bags?|garbage bags?|sacs? poubelle)\b/.test(name)) return "trash_bags";
  return "generic";
}

export function buildHouseholdProductQuery(itemName: string): string {
  return itemName.replace(/\s+/g, " ").trim().slice(0, 120);
}

function isGoogleShoppingUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)google\.(?:com|ca)$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function productLink(result: SerpResult): { url: string | null; type: "google_shopping" | "retailer" | null } {
  const directLink = httpsLink(result.link);
  const shoppingLink = httpsLink(result.product_link);
  const directRetailerLink = directLink && !isGoogleShoppingUrl(directLink) ? directLink : null;
  const url = directRetailerLink ?? shoppingLink ?? directLink;
  if (!url) return { url: null, type: null };
  return { url, type: isGoogleShoppingUrl(url) ? "google_shopping" : "retailer" };
}

function providerDetailStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(entry => typeof entry === "string" ? providerText(entry) : null)
    .filter((entry): entry is string => entry !== null)
    .slice(0, 5);
}

const CANADIAN_RETAILER_NAMES = [
  "amazon.ca", "walmart", "costco", "well.ca", "canadian tire",
  "shoppers drug mart", "london drugs", "real canadian superstore",
  "pc express", "save-on-foods", "save on foods", "staples",
  "best buy canada", "home depot canada",
];
const CLEARLY_US_ONLY_HOSTS = ["amazon.com", "walmart.com", "costco.com", "homedepot.com"];

function isGoogleOrProxyHost(hostname: string): boolean {
  return /(^|\.)google\.(?:com|ca)$/i.test(hostname) ||
    /(^|\.)serpapi\.com$/i.test(hostname);
}

function retailerHost(value: string | null): string | null {
  if (!value) return null;
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./, "");
    return isGoogleOrProxyHost(host) ? null : host;
  } catch {
    return null;
  }
}

function isCanadianRetailer(source: string | null, link: string | null): boolean {
  const host = retailerHost(link);
  if (host?.endsWith(".ca")) return true;
  if (host && CLEARLY_US_ONLY_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`))) {
    return false;
  }
  const name = (source ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (CLEARLY_US_ONLY_HOSTS.some(domain => name.includes(domain))) return false;
  return CANADIAN_RETAILER_NAMES.some(known => name.includes(known));
}

function isClearlyNonCanadianRetailer(source: string | null, link: string | null): boolean {
  const host = retailerHost(link);
  const sourceName = (source ?? "").toLowerCase();
  return CLEARLY_US_ONLY_HOSTS.some(domain =>
    Boolean(host && (host === domain || host.endsWith(`.${domain}`))) ||
    sourceName.includes(domain),
  );
}

const DELIVERY_WORD = /\b(?:delivery|deliver(?:s|ed|ing)?|shipping|ship(?:s|ped|ping)?)\b/i;
const DELIVERY_UNAVAILABLE = /\b(?:no|not|unavailable|out of(?: stock)?)\b.{0,35}\b(?:delivery|shipping)\b|\b(?:delivery|shipping)\b.{0,35}\b(?:not available|unavailable|not offered|out of stock)\b/i;
const PICKUP_WORD = /\b(?:pickup|pick[- ]?up|curbside|in[- ]store)\b/i;
const CALGARY_OR_WIDE_CANADA_DELIVERY =
  /\b(?:calgary|alberta|canada[\s-]?wide|across canada|throughout canada|nationwide|to canada|in canada|within canada)\b/i;

function deliveryTierFromEvidence(
  offer: ProductOfferResult,
  retailerLink: string | null,
): { offerTier: ProductOfferResult["offerTier"]; exclusionReason: ProductOfferResult["exclusionReason"] } {
  const evidence = [offer.availability, ...offer.providerDetails].filter(
    (value): value is string => value !== null,
  );
  if (evidence.some(value => DELIVERY_UNAVAILABLE.test(value))) {
    return { offerTier: "excluded", exclusionReason: "delivery_unavailable" };
  }
  const deliveryEvidence = evidence.filter(value => DELIVERY_WORD.test(value));
  if (!deliveryEvidence.length) {
    return {
      offerTier: "excluded",
      exclusionReason: evidence.some(value => PICKUP_WORD.test(value)) ? "pickup_only" : "no_delivery_evidence",
    };
  }
  if (deliveryEvidence.some(value => CALGARY_OR_WIDE_CANADA_DELIVERY.test(value))) {
    return { offerTier: "calgary_delivery", exclusionReason: null };
  }
  if (isCanadianRetailer(offer.retailer, retailerLink)) {
    return { offerTier: "canadian_delivery", exclusionReason: null };
  }
  if (isClearlyNonCanadianRetailer(offer.retailer, retailerLink)) {
    return { offerTier: "excluded", exclusionReason: "non_canadian" };
  }
  return { offerTier: "excluded", exclusionReason: "retailer_not_confirmed_canadian" };
}

function classifyProviderError(value: unknown): string {
  const message = typeof value === "string"
    ? value
    : value && typeof value === "object" && "message" in value && typeof value.message === "string"
      ? value.message : "";
  const normalized = message.toLowerCase();
  if (/api[\s_-]*key|authentication|unauthorized/.test(normalized)) return "SERPAPI_AUTH_ERROR";
  if (/quota|rate.?limit|searches?.{0,20}(left|remaining|limit)|free plan/.test(normalized)) return "SERPAPI_QUOTA_ERROR";
  if (/location|unsupported engine|invalid parameter|invalid query/.test(normalized)) return "SERPAPI_REQUEST_ERROR";
  return "SERPAPI_PROVIDER_ERROR";
}

export function isSerpApiEmptyResult(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const record = payload as Record<string, unknown>;
  const metadata = [record.search_metadata, record.search_information]
    .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object");
  const status = metadata
    .map(value => providerText(value.status, 40)?.toLowerCase())
    .find(Boolean);
  const state = [
    record.shopping_results_state,
    ...metadata.map(value => value.shopping_results_state),
  ].map(value => providerText(value, 80)?.toLowerCase()).find(Boolean);
  const error = providerText(record.error, 300)?.toLowerCase() ?? "";
  const explicitlyEmpty = /fully empty|no results|empty results/.test(state ?? "");
  const explicitNoResults = /google hasn.t returned any results|no results for this query/.test(error);
  return explicitlyEmpty && explicitNoResults && (!status || status === "success");
}

function providerAvailabilitySignal(
  availability: string | null,
  providerDetails: string[],
): {
  status: ProductOfferResult["localAvailabilityStatus"];
  evidence: string | null;
} {
  const evidenceItems = [availability, ...providerDetails]
    .filter((value): value is string => value !== null);
  const evidence = evidenceItems.join(" ");

  // Generic "in stock" and "free delivery" text is not local evidence. Only
  // provider wording that explicitly identifies pickup or nearby/store stock
  // can qualify as a local offer.
  const pickupPatterns = [
    /\b(?:in[- ]store|curbside|store)\s+pick[- ]?up\b.{0,50}\b(?:available|today|nearby|at)\b/i,
    /\b(?:in[- ]store|curbside)\s+pick[- ]?up\b/i,
    /\bpick[- ]?up\b.{0,50}\b(?:nearby|at\s+(?:the\s+)?(?:store|location|branch))\b/i,
    /\b(?:in stock|available)\b.{0,35}\b(?:nearby|in store|at (?:the )?(?:store|location|branch))\b/i,
    /\b(?:nearby|local|in[- ]store)\b.{0,35}\b(?:in stock|inventory)\b/i,
  ];
  const pickupEvidence = [availability, ...providerDetails]
    .filter((value): value is string => value !== null)
    .find(value => pickupPatterns.some(pattern => pattern.test(value)));
  if (pickupEvidence) {
    return { status: "pickup_verified", evidence: pickupEvidence };
  }

  const deliveryUnavailable = evidenceItems.some(value =>
    /\b(?:no|not|unavailable|out of)\b.{0,30}\b(?:delivery|shipping)\b/i.test(value) ||
    /\b(?:delivery|shipping)\b.{0,30}\b(?:not available|unavailable|not offered|out of stock)\b/i.test(value));
  if (deliveryUnavailable) return { status: "not_available_locally", evidence: null };

  // Only provider text naming Calgary or Alberta confirms the requested
  // delivery region; postal-code or generic delivery text is not enough.
  const deliveryEvidence = evidenceItems
    .find(value =>
      DELIVERY_WORD.test(value) &&
      CALGARY_OR_WIDE_CANADA_DELIVERY.test(value),
    );
  if (deliveryEvidence) {
    return { status: "delivery_verified", evidence: deliveryEvidence };
  }

  // Track generic delivery text separately, but do not display it: it does not
  // prove delivery to Calgary or a particular postal code.
  const onlineDeliveryEvidence = evidenceItems
    .find(value => /\b(?:delivery|shipping|ships?)\b/i.test(value));
  if (onlineDeliveryEvidence) {
    return { status: "online_delivery_unverified", evidence: onlineDeliveryEvidence };
  }

  const explicitUnavailable =
    /\b(?:not|no|unavailable|out of)\b.{0,30}\b(?:pickup|in stock|stock)\b/i.test(evidence) ||
    /\b(?:pickup|stock)\b.{0,30}\b(?:not available|unavailable|out of stock)\b/i.test(evidence);
  if (explicitUnavailable) return { status: "not_available_locally", evidence: null };

  return { status: "coverage_unknown", evidence: availability };
}

function packageQuantity(
  text: string,
  itemName: string,
  itemUnit: string,
): { quantity: number; unit: string } | null {
  const category = productCategory(itemName);
  const normalizedUnit = itemUnit.toLowerCase().replace(/s$/, "") || "unit";
  const unitName = category === "toilet_paper" ? "rolls"
    : category === "paper_towels" ? "rolls"
      : category === "trash_bags" ? "bags"
        : normalizedUnit.endsWith("s") ? normalizedUnit : `${normalizedUnit}s`;

  // Never treat sheet counts as roll counts: product titles often contain both
  // (for example, "363 sheets" for a triple roll). Only accept count units
  // that match the household item being compared.
  const countUnits = category === "toilet_paper"
    ? "(?:rolls?|rouleaux)"
    : category === "paper_towels"
      ? "(?:rolls?)"
      : category === "trash_bags"
        ? "(?:bags?)"
        : normalizedUnit === "sheet"
          ? "(?:sheets?)"
          : normalizedUnit === "roll"
            ? "(?:rolls?)"
            : normalizedUnit === "bag"
              ? "(?:bags?)"
              : "(?:units?)";

  if (category === "toilet_paper") {
    const casePacks = text.match(/\b(\d+(?:[.,]\d+)?)\s*(?:cases?|cartons?)\s*(?:of\s*)?(\d+(?:[.,]\d+)?)\s*(?:packs?)\s*(?:of\s*)?(\d+(?:[.,]\d+)?)\s*rolls?\b/i);
    if (casePacks) {
      const quantity = casePacks.slice(1).reduce((total, value) => total * Number(value.replace(",", ".")), 1);
      if (Number.isFinite(quantity) && quantity > 0) return { quantity, unit: "rolls" };
    }
    const multiPack = text.match(/\b(\d+(?:[.,]\d+)?)\s*(?:packs?|cases?|cartons?)\s*(?:of\s*)?(\d+(?:[.,]\d+)?)\s*rolls?\b/i);
    if (multiPack) {
      const quantity = Number(multiPack[1].replace(",", ".")) * Number(multiPack[2].replace(",", "."));
      if (Number.isFinite(quantity) && quantity > 0) return { quantity, unit: "rolls" };
    }
  }

  const multiCount = text.match(new RegExp(
    `\\b(\\d+(?:[.,]\\d+)?)\\s*(?:x|×)\\s*(\\d+(?:[.,]\\d+)?)\\s*${countUnits}\\b`, "i",
  ));
  if (multiCount) {
    const quantity = Number(multiCount[1].replace(",", ".")) * Number(multiCount[2].replace(",", "."));
    if (Number.isFinite(quantity) && quantity > 0) return { quantity, unit: unitName };
  }

  const explicitCount = text.match(new RegExp(
    `\\b(\\d+(?:[.,]\\d+)?)\\s*(?:(?:single|double|triple|quadruple)\\s*)?${countUnits}\\b`, "i",
  ));
  if (explicitCount) {
    const quantity = Number(explicitCount[1].replace(",", "."));
    if (Number.isFinite(quantity) && quantity > 0) return { quantity, unit: unitName };
  }

  return null;
}

function packageType(text: string): "pack" | "case" | "unknown" {
  if (/\b(?:case|cases|carton|cartons|case\s+pack)\b/i.test(text)) return "case";
  if (/\b(?:multi[\s-]?pack|packs?|pk)\b/i.test(text)) return "pack";
  return "unknown";
}

function explicitCurrency(value: string | null): "CAD" | "USD" | "EUR" | "GBP" | null {
  if (!value) return null;
  if (/\bCAD\b|CA\$|C\$/i.test(value)) return "CAD";
  if (/\bUSD\b|US\$/i.test(value)) return "USD";
  if (/\bEUR\b|€/.test(value)) return "EUR";
  if (/\bGBP\b|£/.test(value)) return "GBP";
  return null;
}

function calculatedUnitPrice(listedPrice: string | null, extractedPrice: unknown, quantity: number | null): string | null {
  if (!listedPrice || !quantity || typeof extractedPrice !== "number" || !Number.isFinite(extractedPrice) || extractedPrice < 0) {
    return null;
  }
  if (/\b(?:from|starting at|each|per)\b|[–—]/i.test(listedPrice)) return null;

  const amount = (extractedPrice / quantity).toFixed(2);
  const prefix = listedPrice.match(/^(?:CA\$|C\$|US\$|CAD\s*|USD\s*|[$€£¥])\s*/i)?.[0] ?? "";
  const suffix = listedPrice.match(/\s*(?:CAD|USD|EUR|GBP)$/i)?.[0] ?? "";
  return `${prefix}${amount}${suffix}`;
}

export function normalizeSerpApiOffers(payload: unknown, itemName = "", itemUnit = ""): ProductOfferResult[] {
  if (!payload || typeof payload !== "object") return [];
  const results = (payload as { shopping_results?: unknown }).shopping_results;
  if (!Array.isArray(results)) return [];
  const offers: ProductOfferResult[] = [];

  for (const [index, raw] of results.slice(0, 50).entries()) {
    if (!raw || typeof raw !== "object") continue;
    const result = raw as SerpResult;
    const title = providerText(result.title, 500);

    const productId = providerText(result.product_id, 100);
    const position = providerText(result.position, 20);
    const sizeDetails = [
      result.product_size,
      result.pack_size,
      result.unit_pricing_measure,
    ].map(value => providerText(value, 100)).find(Boolean) ?? null;
    const quantityInfo = packageQuantity([sizeDetails, title].filter(Boolean).join(" "), itemName, itemUnit);
    const packageTypeValue = packageType([sizeDetails, title].filter(Boolean).join(" "));
    const link = productLink(result);
    const listedPrice = providerText(result.price, 100) ??
      (typeof result.extracted_price === "number" && Number.isFinite(result.extracted_price)
        ? String(result.extracted_price) : null);
    const currencyCode = explicitCurrency(listedPrice);
    const shippingDetails = Array.isArray(result.shipping)
      ? providerDetailStrings(result.shipping)
      : [providerText(result.shipping)].filter((value): value is string => value !== null);
    const providerDetails = [
      providerText(result.delivery),
      ...shippingDetails,
      providerText(result.snippet),
      ...providerDetailStrings(result.extensions),
      providerText(result.tag),
    ].filter((value): value is string => value !== null).slice(0, 8);
    const rawAvailability = providerText(result.availability ?? result.stock_status, 160);
    const availabilitySignal = providerAvailabilitySignal(rawAvailability, providerDetails);

    const offer: ProductOfferResult = {
      id: productId ?? `result-${position ?? index + 1}`,
      title: title ?? "Product title not supplied",
      retailer: providerText(result.source ?? result.store, 120),
      listedPrice,
      packDetails: sizeDetails ?? (quantityInfo ? `${quantityInfo.quantity} ${quantityInfo.unit}` : null),
      packageQuantity: quantityInfo?.quantity ?? null,
      packageUnit: quantityInfo?.unit ?? null,
      packageType: packageTypeValue,
      calculatedUnitPrice: calculatedUnitPrice(listedPrice, result.extracted_price, quantityInfo?.quantity ?? null),
      currencyCode,
      currencyConfirmed: currencyCode !== null,
      providerDetails,
      availability: providerText(availabilitySignal.evidence, 160),
      productUrl: link.url,
      productUrlType: link.type,
      localAvailabilityStatus: availabilitySignal.status,
      localStorePresence: "unknown",
      localCoverageSource: null,
      localCoverageCheckedAt: null,
      localPriceStatus: "provider_listing_only",
      eligibleForLocalPriceRanking: false,
      offerTier: "excluded",
      exclusionReason: null,
    };
    offers.push(classifyProductOffer(offer, itemName, link.url));
  }
  return offers;
}

export function filterDisplayableOffers(
  offers: ProductOfferResult[],
): ProductOfferResult[] {
  return offers
    .filter(offer => offer.offerTier !== "excluded")
    .sort((left, right) => {
      const rank = { calgary_delivery: 0, canadian_delivery: 1, excluded: 2 };
      return rank[left.offerTier] - rank[right.offerTier];
    });
}

const TOILET_PAPER_TITLE = /\b(?:toilet\s*(?:paper|tissue|rolls?)|bath(?:room)?\s*tissue|papier toilette|papier hygi[eé]nique|rouleaux?\s+de\s+papier\s+toilette)\b/i;
const TOILET_PAPER_ACCESSORY = /\b(?:empty|vides?|craft(?:s|ing)?|diy|holders?|supports?|dispensers?|distributeurs?|stands?|storage|rangement|bricolage|artisanat|loisirs?\s+cr[eé]atifs?)\b/i;
const CARDBOARD_TUBE = /\b(?:cardboard|carton)\b.{0,28}\b(?:tubes?|cores?)\b|\b(?:tubes?|cores?)\b.{0,28}\b(?:cardboard|carton)\b/i;

export function filterRelevantOffers(
  offers: ProductOfferResult[],
  itemName: string,
): ProductOfferResult[] {
  const category = productCategory(itemName);
  return offers.filter(offer => {
    // A result is only useful for comparison when the provider gave a title,
    // retailer, listed price, and a valid HTTPS product or Shopping link.
    if (!offer.title || !offer.retailer || !offer.listedPrice || !offer.productUrl) return false;

    const title = offer.title;
    if (category === "toilet_paper") {
      return TOILET_PAPER_TITLE.test(title) &&
        !TOILET_PAPER_ACCESSORY.test(title) &&
        !CARDBOARD_TUBE.test(title);
    }

    if (category === "paper_towels") {
      return /\b(?:paper towels?|kitchen towels?|essuie-tout)\b/i.test(title) &&
        !/\b(?:holder|support|dispenser|craft|empty|cardboard|carton)\b/i.test(title);
    }
    if (category === "dish_soap") {
      return /\b(?:dish soap|dishwashing liquid|dish detergent|liquid dish soap)\b/i.test(title) &&
        !/\b(?:dispenser|holder|empty|craft|cardboard|carton)\b/i.test(title);
    }
    if (category === "laundry_detergent") {
      return /\b(?:laundry detergent|washing detergent|laundry pods|laundry soap)\b/i.test(title) &&
        !/\b(?:dispenser|holder|empty|craft|cardboard|carton)\b/i.test(title);
    }
    if (category === "trash_bags") {
      return /\b(?:trash bags?|garbage bags?|sacs? poubelle)\b/i.test(title) &&
        !/\b(?:holder|dispenser|empty|craft|cardboard|carton)\b/i.test(title);
    }
    return !/\b(?:empty|vides?|craft(?:s|ing)?|diy|cardboard\s+tubes?|tubes?\s+en\s+carton|bricolage|artisanat)\b/i.test(title);
  });
}

function classifyProductOffer(
  offer: ProductOfferResult,
  itemName: string,
  retailerLink: string | null,
): ProductOfferResult {
  let result: ReturnType<typeof deliveryTierFromEvidence>;
  if (
    offer.title === "Product title not supplied" ||
    !offer.retailer ||
    !offer.listedPrice ||
    !offer.productUrl
  ) {
    result = { offerTier: "excluded", exclusionReason: "incomplete_listing" };
  } else if (!filterRelevantOffers([offer], itemName).length) {
    result = { offerTier: "excluded", exclusionReason: "irrelevant_product" };
  } else {
    result = deliveryTierFromEvidence(offer, retailerLink);
  }

  const localAvailabilityStatus = result.offerTier === "calgary_delivery"
    ? "delivery_verified"
    : result.offerTier === "canadian_delivery"
      ? "online_delivery_unverified"
      : result.exclusionReason === "pickup_only"
        ? "pickup_verified"
        : result.exclusionReason === "delivery_unavailable"
          ? "not_available_locally"
          : offer.localAvailabilityStatus;

  return {
    ...offer,
    localAvailabilityStatus,
    offerTier: result.offerTier,
    exclusionReason: result.exclusionReason,
  };
}

export function classifyProductOfferSearch(
  offers: ProductOfferResult[],
  rawResultCount: number,
): ProductOfferSearchClassification {
  const displayable = filterDisplayableOffers(offers);
  const excludedOffers = offers.filter(offer => offer.offerTier === "excluded");
  const droppedByReason = new Map<ProductOfferDropReason, number>();
  for (const offer of excludedOffers) {
    if (offer.exclusionReason) {
      droppedByReason.set(offer.exclusionReason, (droppedByReason.get(offer.exclusionReason) ?? 0) + 1);
    }
  }

  const resultLimitCount = Math.max(0, rawResultCount - Math.min(rawResultCount, 50));
  const unreadableCount = Math.max(0, Math.min(rawResultCount, 50) - offers.length);
  if (unreadableCount > 0) droppedByReason.set("unreadable_result", unreadableCount);
  if (resultLimitCount > 0) droppedByReason.set("result_limit", resultLimitCount);

  const droppedByReasonList = [...droppedByReason.entries()]
    .map(([reason, count]) => ({ reason, count }));

  return {
    offers: displayable,
    excludedOffers,
    debug: {
      rawResultCount,
      normalizedResultCount: offers.length,
      tierOneCount: displayable.filter(offer => offer.offerTier === "calgary_delivery").length,
      tierTwoCount: displayable.filter(offer => offer.offerTier === "canadian_delivery").length,
      droppedCount: excludedOffers.length + unreadableCount + resultLimitCount,
      droppedByReason: droppedByReasonList,
    },
  };
}

export function buildSerpApiSearchUrl(
  query: string,
  apiKey: string,
  engine: SerpApiShoppingEngine = "google_shopping",
  location = "Calgary, Alberta, Canada",
): URL {
  const url = new URL("https://serpapi.com/search.json");
  url.searchParams.set("engine", engine);
  url.searchParams.set("q", query);
  url.searchParams.set("google_domain", "google.ca");
  url.searchParams.set("gl", "ca");
  url.searchParams.set("hl", "en");
  url.searchParams.set("location", location);
  url.searchParams.set("num", "10");
  url.searchParams.set("api_key", apiKey);
  return url;
}

export async function searchSerpApiShopping(
  query: string,
  apiKey: string,
  options: {
    engine?: SerpApiShoppingEngine;
    itemName?: string;
    itemUnit?: string;
    location?: string;
  } = {},
): Promise<ProductOfferSearchDetails> {
  const url = buildSerpApiSearchUrl(query, apiKey, options.engine, options.location);

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error("SERPAPI_NETWORK");
  }
  if (!response.ok) {
    const errorPayload: unknown = await response.json().catch(() => null);
    if (errorPayload && typeof errorPayload === "object" && "error" in errorPayload) {
      throw new Error(classifyProviderError(errorPayload.error));
    }
    throw new Error(`SERPAPI_HTTP_${response.status}`);
  }

  const payload: unknown = await response.json().catch(() => {
    throw new Error("SERPAPI_INVALID_RESPONSE");
  });
  if (!payload || typeof payload !== "object") throw new Error("SERPAPI_INVALID_RESPONSE");
  if ("error" in payload && isSerpApiEmptyResult(payload)) {
    return { rawResultCount: 0, offers: [] };
  }
  if ("error" in payload) {
    throw new Error(classifyProviderError(payload.error));
  }
  const rawResults = (payload as { shopping_results?: unknown }).shopping_results;
  const rawResultCount = Array.isArray(rawResults) ? rawResults.length : 0;
  return {
    rawResultCount,
    offers: normalizeSerpApiOffers(payload, options.itemName ?? query, options.itemUnit ?? ""),
  };
}
