import type { InventoryItem, PurchaseProposalInput } from "@workspace/api-client-react";

export type SampleRetailer = "Walmart Canada" | "Costco Canada" | "Amazon.ca";

export type SampleCartLine = {
  itemId: string;
  itemName: string;
  unit: string;
  retailer: SampleRetailer;
  sampleTitle: string;
  samplePackageDescription: string;
  samplePriceCents: number;
  unitsPerPackage: number;
  packageCount: number;
  idempotencyKey: string;
  retailerSearchUrl: string;
  failedMessage?: string;
  submitted?: boolean;
};

type RetailerDetails = {
  searchUrl: (itemName: string) => string;
  priceCents: number;
  packageDescription: string;
  sampleLabel: string;
};

export const SAMPLE_RETAILERS: Record<SampleRetailer, RetailerDetails> = {
  "Walmart Canada": {
    searchUrl: (name) => `https://www.walmart.ca/search?q=${encodeURIComponent(name)}`,
    priceCents: 899,
    packageDescription: "1 household pack",
    sampleLabel: "Walmart household essentials sample",
  },
  "Costco Canada": {
    searchUrl: (name) => `https://www.costco.ca/CatalogSearch?keyword=${encodeURIComponent(name)}`,
    priceCents: 1399,
    packageDescription: "1 value pack",
    sampleLabel: "Costco value-size essentials sample",
  },
  "Amazon.ca": {
    searchUrl: (name) => `https://www.amazon.ca/s?k=${encodeURIComponent(name)}`,
    priceCents: 1099,
    packageDescription: "1 everyday pack",
    sampleLabel: "Amazon.ca everyday essentials sample",
  },
};

export function isLowStockItem(item: InventoryItem): boolean {
  return item.quantity <= 0 || item.runningLow || item.quantity <= item.lowThreshold;
}

function unitsPerPackage(itemName: string): number {
  return /toilet paper|bathroom tissue|toilet tissue/i.test(itemName) ? 12 : 1;
}

function defaultRetailer(itemName: string): SampleRetailer {
  return /bulk|paper towel|garbage bag/i.test(itemName) ? "Costco Canada" : "Walmart Canada";
}

export function createSampleCartLine(
  item: InventoryItem,
  retailer: SampleRetailer = defaultRetailer(item.name),
  idempotencyKey = crypto.randomUUID(),
): SampleCartLine {
  const details = SAMPLE_RETAILERS[retailer];
  const units = unitsPerPackage(item.name);
  return {
    itemId: item.id,
    itemName: item.name,
    unit: item.unit,
    retailer,
    sampleTitle: `[Homi sample] ${item.name} · ${details.sampleLabel}`,
    samplePackageDescription: `${details.packageDescription}${units > 1 ? ` · ${units} ${item.unit} per package` : ""}`,
    samplePriceCents: details.priceCents,
    unitsPerPackage: units,
    packageCount: 1,
    idempotencyKey,
    retailerSearchUrl: details.searchUrl(item.name),
  };
}

export function changeSampleRetailer(
  line: SampleCartLine,
  retailer: SampleRetailer,
  idempotencyKey = crypto.randomUUID(),
): SampleCartLine {
  const details = SAMPLE_RETAILERS[retailer];
  return {
    ...line,
    retailer,
    sampleTitle: `[Homi sample] ${line.itemName} · ${details.sampleLabel}`,
    samplePackageDescription: `${details.packageDescription}${line.unitsPerPackage > 1 ? ` · ${line.unitsPerPackage} ${line.unit} per package` : ""}`,
    samplePriceCents: details.priceCents,
    idempotencyKey,
    retailerSearchUrl: details.searchUrl(line.itemName),
    failedMessage: undefined,
    submitted: false,
  };
}

export function restoreSampleCart(saved: unknown, inventory: InventoryItem[]): SampleCartLine[] {
  if (!Array.isArray(saved)) return [];
  const inventoryById = new Map(inventory.map((item) => [item.id, item]));
  const seenItems = new Set<string>();
  const restored = saved.flatMap((value): SampleCartLine[] => {
    if (!value || typeof value !== "object") return [];
    const line = value as Partial<SampleCartLine>;
    const item = typeof line.itemId === "string" ? inventoryById.get(line.itemId) : undefined;
    if (!item || seenItems.has(item.id) || typeof line.retailer !== "string" || !Object.hasOwn(SAMPLE_RETAILERS, line.retailer)) return [];
    seenItems.add(item.id);
    const base = createSampleCartLine(item, line.retailer as SampleRetailer);
    let packageCount = Number.isInteger(line.packageCount) && Number(line.packageCount) >= 1 && Number(line.packageCount) <= 100
      ? Number(line.packageCount)
      : 1;
    const samplePriceCents = Number(line.samplePriceCents);
    const safePriceCents = Number.isSafeInteger(samplePriceCents) && samplePriceCents > 0 && samplePriceCents <= 10_000_000
      ? samplePriceCents
      : base.samplePriceCents;
    packageCount = Math.min(packageCount, Math.max(1, Math.floor(10_000_000 / safePriceCents)));
    const idempotencyKey = typeof line.idempotencyKey === "string" && /^[0-9a-f-]{36}$/i.test(line.idempotencyKey)
      ? line.idempotencyKey
      : base.idempotencyKey;
    return [{
      ...base,
      sampleTitle: typeof line.sampleTitle === "string" ? line.sampleTitle : base.sampleTitle,
      samplePackageDescription: typeof line.samplePackageDescription === "string" ? line.samplePackageDescription : base.samplePackageDescription,
      samplePriceCents: safePriceCents,
      packageCount,
      idempotencyKey,
      failedMessage: typeof line.failedMessage === "string" ? line.failedMessage : undefined,
      submitted: line.submitted === true,
    }];
  });
  return restored;
}

export function sampleCartTotalCents(lines: SampleCartLine[]): number {
  return lines.reduce((sum, line) => sum + line.samplePriceCents * line.packageCount, 0);
}

export function sampleLineProposal(line: SampleCartLine): PurchaseProposalInput {
  return {
    itemId: line.itemId,
    itemName: line.itemName,
    productTitle: line.sampleTitle,
    retailer: line.retailer,
    productUrl: line.retailerSearchUrl,
    listedPrice: null,
    currencyCode: "CAD",
    estimatedTotalCents: line.samplePriceCents * line.packageCount,
    estimateBasis: "household_estimate",
    packageCount: line.packageCount,
    unitsPerPackage: line.unitsPerPackage,
    idempotencyKey: line.idempotencyKey,
  };
}
