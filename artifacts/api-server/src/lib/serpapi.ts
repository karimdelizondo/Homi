type SerpResult = Record<string, unknown>;

export type ProductOfferResult = {
  id: string;
  title: string;
  retailer: string | null;
  listedPrice: string | null;
  packDetails: string | null;
  providerDetails: string[];
  availability: string | null;
  productUrl: string | null;
};

export type SerpApiShoppingEngine = "google_shopping" | "google_shopping_light";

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

function providerDetailStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(entry => typeof entry === "string" ? providerText(entry) : null)
    .filter((entry): entry is string => entry !== null)
    .slice(0, 5);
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

export function normalizeSerpApiOffers(payload: unknown): ProductOfferResult[] {
  if (!payload || typeof payload !== "object") return [];
  const results = (payload as { shopping_results?: unknown }).shopping_results;
  if (!Array.isArray(results)) return [];
  const offers: ProductOfferResult[] = [];

  for (const [index, raw] of results.slice(0, 10).entries()) {
    if (!raw || typeof raw !== "object") continue;
    const result = raw as SerpResult;
    const title = providerText(result.title, 500);
    if (!title) continue;

    const productId = providerText(result.product_id, 100);
    const position = providerText(result.position, 20);
    const packDetails = [
      result.product_size,
      result.pack_size,
      result.quantity,
      result.unit_pricing_measure,
    ].map(value => providerText(value, 100)).find(Boolean) ?? null;
    const providerDetails = [
      providerText(result.delivery),
      providerText(result.snippet),
      ...providerDetailStrings(result.extensions),
    ].filter((value): value is string => value !== null).slice(0, 6);

    offers.push({
      id: productId ?? `result-${position ?? index + 1}`,
      title,
      retailer: providerText(result.source ?? result.store, 120),
      listedPrice: providerText(result.price, 100),
      packDetails,
      providerDetails,
      availability: providerText(result.availability ?? result.stock_status, 160),
      productUrl: httpsLink(result.link ?? result.product_link),
    });
  }
  return offers;
}

export async function searchSerpApiShopping(
  query: string,
  apiKey: string,
  engine: SerpApiShoppingEngine = "google_shopping",
): Promise<ProductOfferResult[]> {
  const url = new URL("https://serpapi.com/search.json");
  url.searchParams.set("engine", engine);
  url.searchParams.set("q", query);
  url.searchParams.set("google_domain", "google.ca");
  url.searchParams.set("gl", "ca");
  url.searchParams.set("hl", "en");
  url.searchParams.set("location", "Calgary, Alberta, Canada");
  url.searchParams.set("num", "10");
  url.searchParams.set("api_key", apiKey);

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error("SERPAPI_NETWORK");
  }
  if (!response.ok) throw new Error(`SERPAPI_HTTP_${response.status}`);

  const payload: unknown = await response.json().catch(() => {
    throw new Error("SERPAPI_INVALID_RESPONSE");
  });
  if (!payload || typeof payload !== "object") throw new Error("SERPAPI_INVALID_RESPONSE");
  if ("error" in payload && isSerpApiEmptyResult(payload)) return [];
  if ("error" in payload) {
    throw new Error(classifyProviderError(payload.error));
  }
  return normalizeSerpApiOffers(payload);
}
