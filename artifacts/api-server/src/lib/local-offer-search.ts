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

  const normalizedPostalCode = postalCode?.replace(/\s+/g, "").toUpperCase();
  return normalizedPostalCode || null;
}
