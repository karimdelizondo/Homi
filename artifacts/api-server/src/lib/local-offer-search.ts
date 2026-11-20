const CALGARY_POSTAL_CODE_PATTERN =
  /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTVWXYZ] ?\d[ABCEGHJ-NPRSTVWXYZ]\d$/i;
const POSTAL_GEOCODE_CACHE_MS = 24 * 60 * 60 * 1000;
const OFFER_SEARCH_CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_OFFER_SEARCH_CACHE_ENTRIES = 500;
const NOMINATIM_MIN_INTERVAL_MS = 1_000;

export type GeocodedCalgaryPostalCode = {
  latitude: number;
  longitude: number;
};

type CacheEntry<T> = { expiresAt: number; value: T };

function normalizePostalFormat(value: string): string {
  const compact = value.replace(/\s/g, "").toUpperCase();
  return `${compact.slice(0, 3)} ${compact.slice(3)}`;
}

export function normalizeCalgaryOfferSearchInput(
  city: string,
  province: string,
  postalCode: string | null | undefined,
): string | null {
  if (
    city.trim().toLowerCase() !== "calgary" ||
    !/^(?:ab|alberta)$/i.test(province.trim())
  ) {
    throw new Error("Homi only supports product searches for Calgary, Alberta.");
  }

  const input = postalCode?.trim() ?? "";
  if (!input) return null;
  if (!CALGARY_POSTAL_CODE_PATTERN.test(input)) {
    throw new Error("Enter a valid Calgary postal code, such as T2X 1A1.");
  }

  const normalized = normalizePostalFormat(input);
  if (!/^T[123]/.test(normalized)) {
    throw new Error("Enter a Calgary-area postal code beginning with T1, T2, or T3.");
  }
  return normalized;
}

function cacheGet<T>(cache: Map<string, CacheEntry<T>>, key: string, now: number): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  now: number,
): void {
  cache.set(key, { value, expiresAt: now + ttlMs });
}

function postcodeFromAddress(address: Record<string, unknown> | undefined): string | null {
  const value = address?.postcode;
  if (typeof value !== "string") return null;
  return value.replace(/\s/g, "").toUpperCase();
}

function isCalgaryAddress(address: Record<string, unknown> | undefined, displayName: unknown): boolean {
  const localityKeys = ["city", "town", "village", "municipality", "county", "city_district"];
  const locality = localityKeys
    .map(key => address?.[key])
    .filter((value): value is string => typeof value === "string")
    .map(value => value.toLowerCase());
  if (locality.includes("calgary")) return true;
  return typeof displayName === "string" &&
    displayName.split(",").some(part => part.trim().toLowerCase() === "calgary");
}

/**
 * Creates a bounded in-memory geocoder. Results are never persisted and
 * Nominatim is called no faster than its published one-request-per-second cap.
 */
export function createCalgaryPostalGeocoder({
  fetcher = fetch,
  now = Date.now,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
}: {
  fetcher?: typeof fetch;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
} = {}) {
  const cache = new Map<string, CacheEntry<GeocodedCalgaryPostalCode>>();
  const inFlight = new Map<string, Promise<GeocodedCalgaryPostalCode>>();
  let lastRequestAt = 0;
  let requestQueue: Promise<void> = Promise.resolve();

  async function throttleNominatim(): Promise<void> {
    const queued = requestQueue.then(async () => {
      const delay = Math.max(0, NOMINATIM_MIN_INTERVAL_MS - (now() - lastRequestAt));
      if (delay > 0) await wait(delay);
      lastRequestAt = now();
    });
    requestQueue = queued.catch(() => undefined);
    await queued;
  }

  return async function geocodeCalgaryPostalCode(
    normalizedPostalCode: string,
  ): Promise<GeocodedCalgaryPostalCode> {
    const cached = cacheGet(cache, normalizedPostalCode, now());
    if (cached) return cached;
    const pending = inFlight.get(normalizedPostalCode);
    if (pending) return pending;

    const request = (async () => {
      await throttleNominatim();
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("addressdetails", "1");
      url.searchParams.set("limit", "1");
      url.searchParams.set("countrycodes", "ca");
      url.searchParams.set("postalcode", normalizedPostalCode);
      url.searchParams.set("city", "Calgary");

      let response: Response;
      try {
        response = await fetcher(url, {
          headers: { "User-Agent": "Homi/1.0 (Calgary household product search)" },
          signal: AbortSignal.timeout(8_000),
        });
      } catch {
        throw new Error("LOCAL_GEOCODING_UNAVAILABLE");
      }
      if (!response.ok) throw new Error("LOCAL_GEOCODING_UNAVAILABLE");

      const results: unknown = await response.json().catch(() => {
        throw new Error("LOCAL_GEOCODING_UNAVAILABLE");
      });
      if (!Array.isArray(results) || !results.length) {
        throw new Error("LOCAL_POSTAL_CODE_NOT_FOUND");
      }
      const result = results[0];
      if (!result || typeof result !== "object") throw new Error("LOCAL_POSTAL_CODE_NOT_FOUND");
      const record = result as Record<string, unknown>;
      const address = record.address && typeof record.address === "object"
        ? record.address as Record<string, unknown>
        : undefined;
      const countryCode = address?.country_code;
      const resultPostcode = postcodeFromAddress(address);
      const expectedPostcode = normalizedPostalCode.replace(/\s/g, "").toUpperCase();
      const latitude = Number(record.lat);
      const longitude = Number(record.lon);

      if (
        typeof countryCode !== "string" ||
        countryCode.toLowerCase() !== "ca" ||
        !isCalgaryAddress(address, record.display_name) ||
        (resultPostcode !== null && resultPostcode !== expectedPostcode) ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude)
      ) {
        throw new Error("LOCAL_POSTAL_CODE_NOT_FOUND");
      }

      const coordinates = { latitude, longitude };
      if (cache.size >= MAX_OFFER_SEARCH_CACHE_ENTRIES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) cache.delete(oldestKey);
      }
      cacheSet(cache, normalizedPostalCode, coordinates, POSTAL_GEOCODE_CACHE_MS, now());
      return coordinates;
    })();

    inFlight.set(normalizedPostalCode, request);
    try {
      return await request;
    } finally {
      inFlight.delete(normalizedPostalCode);
    }
  };
}

export type ProductOfferSearchCacheValue<T> = {
  value: T;
  cacheHit: boolean;
};

/**
 * Caches non-user-specific offer results in memory and coalesces identical
 * in-flight searches, so retries do not create extra SerpApi requests.
 */
export function createProductOfferSearchCache({
  now = Date.now,
  ttlMs = OFFER_SEARCH_CACHE_MS,
  maxEntries = MAX_OFFER_SEARCH_CACHE_ENTRIES,
}: {
  now?: () => number;
  ttlMs?: number;
  maxEntries?: number;
} = {}) {
  const cache = new Map<string, CacheEntry<unknown>>();
  const inFlight = new Map<string, Promise<unknown>>();

  return async function getOrLoad<T>(
    key: string,
    load: () => Promise<T>,
    shouldCache: (value: T) => boolean = () => true,
  ): Promise<ProductOfferSearchCacheValue<T>> {
    const cached = cacheGet<T>(cache as Map<string, CacheEntry<T>>, key, now());
    if (cached !== null) return { value: cached, cacheHit: true };

    const pending = inFlight.get(key);
    if (pending) return { value: await pending as T, cacheHit: false };

    const request = load();
    inFlight.set(key, request);
    try {
      const value = await request;
      if (shouldCache(value)) {
        if (cache.size >= maxEntries) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cacheSet(cache, key, value, ttlMs, now());
      }
      return { value, cacheHit: false };
    } finally {
      inFlight.delete(key);
    }
  };
}

export const geocodeCalgaryPostalCode = createCalgaryPostalGeocoder();
export const getCachedProductOfferSearch = createProductOfferSearchCache();
