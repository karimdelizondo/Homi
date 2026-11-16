export const LOCAL_OFFER_SEARCH_DISABLED_CODE = "LOCAL_OFFER_SOURCE_UNAVAILABLE";
export const LOCAL_OFFER_SEARCH_DISABLED_MESSAGE =
  "Postal-area product search is paused until Homi can verify Calgary postal geography and product offers at specific branches. No SerpApi search or monthly quota was used.";

export function normalizeCalgaryOfferSearchInput(
  city: string,
  province: string,
  postalCode: string | null | undefined,
): string {
  if (
    city.trim().toLowerCase() !== "calgary" ||
    !/^(?:ab|alberta)$/i.test(province.trim())
  ) {
    throw new Error("Homi only supports product searches for Calgary, Alberta.");
  }

  const normalizedPostalCode = postalCode?.replace(/\s+/g, "").toUpperCase();
  if (!normalizedPostalCode) {
    throw new Error("A Canadian postal code is required for a local offer search.");
  }
  return normalizedPostalCode;
}

export function requireLocalOfferSource(): never {
  throw new Error(LOCAL_OFFER_SEARCH_DISABLED_CODE);
}
