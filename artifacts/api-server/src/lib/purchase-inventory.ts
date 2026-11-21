const MAX_PACKAGES_PER_PROPOSAL = 100;
const MAX_UNITS_PER_PACKAGE = 1000;
const MAX_INVENTORY_ADD = 100000;

function normalizedItemName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function defaultUnitsPerPackage(itemName: string): number {
  const normalized = normalizedItemName(itemName);
  if (
    normalized.includes("toiletpaper")
    || normalized.includes("toilettissue")
    || normalized.includes("bathroomtissue")
  ) return 12;
  return 1;
}

export function parseCadPriceCents(value: string | null | undefined): number | null {
  if (!value) return null;
  const normalized = value.trim().replace(/[$\s]/g, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function calculatePackageTotalCents(pricePerPackageCents: number, packageCount: number): number | null {
  if (
    !Number.isSafeInteger(pricePerPackageCents)
    || pricePerPackageCents < 1
    || !Number.isInteger(packageCount)
    || packageCount < 1
    || packageCount > MAX_PACKAGES_PER_PROPOSAL
  ) return null;
  const total = pricePerPackageCents * packageCount;
  return Number.isSafeInteger(total) && total <= 10000000 ? total : null;
}

export function validatePurchasePackageTerms(input: {
  itemName: string;
  totalCents: number;
  packageCount: number;
  unitsPerPackage: number;
}): string | null {
  const { itemName, totalCents, packageCount, unitsPerPackage } = input;
  if (!Number.isInteger(packageCount) || packageCount < 1 || packageCount > MAX_PACKAGES_PER_PROPOSAL) {
    return "Choose between 1 and 100 packages.";
  }
  if (!Number.isInteger(unitsPerPackage) || unitsPerPackage < 1 || unitsPerPackage > MAX_UNITS_PER_PACKAGE) {
    return "Units per package must be a whole number from 1 to 1000.";
  }
  if (packageCount * unitsPerPackage > MAX_INVENTORY_ADD) {
    return "This purchase would exceed the inventory quantity limit.";
  }
  if (!Number.isSafeInteger(totalCents) || totalCents < packageCount || totalCents > 10000000) {
    return "The total must be a valid CAD amount for the selected package count.";
  }
  if (totalCents % packageCount !== 0) {
    return "The estimated total must divide evenly across the selected packages.";
  }
  const expectedUnits = defaultUnitsPerPackage(itemName);
  const normalized = normalizedItemName(itemName);
  const isKnownPackItem = normalized.includes("toiletpaper")
    || normalized.includes("toilettissue")
    || normalized.includes("bathroomtissue")
    || normalized.includes("dishsoap");
  if (isKnownPackItem && unitsPerPackage !== expectedUnits) {
    return `${itemName} must use ${expectedUnits} inventory ${expectedUnits === 1 ? "unit" : "units"} per package.`;
  }
  return null;
}

export function inventoryIncrease(packageCount: number, unitsPerPackage: number): number {
  return packageCount * unitsPerPackage;
}
