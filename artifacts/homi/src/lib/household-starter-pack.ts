import type { InventoryItem, ItemInputCategory } from "@workspace/api-client-react";

export type StarterPackDefinition = {
  id: string;
  name: string;
  category: ItemInputCategory;
  unit: string;
  aliases: string[];
  targetPerPerson: number;
};

export type StarterPackDraft = {
  definition: StarterPackDefinition;
  selected: boolean;
  actualQuantity: number;
  lowThreshold: number;
  parLevel: number;
  thresholdEdited: boolean;
  targetEdited: boolean;
};

export type StarterPackBatchResult = {
  createdIds: string[];
  failures: Array<{ id: string; error: unknown }>;
};

export const HOUSEHOLD_ESSENTIALS_PACK: StarterPackDefinition[] = [
  { id: "toilet-paper", name: "Toilet paper", category: "Bathroom", unit: "rolls", aliases: ["toilet paper", "bathroom tissue"], targetPerPerson: 8 },
  { id: "paper-towels", name: "Paper towels", category: "Kitchen", unit: "rolls", aliases: ["paper towel", "paper towels"], targetPerPerson: 4 },
  { id: "garbage-bags", name: "Garbage bags", category: "Cleaning", unit: "bags", aliases: ["garbage bag", "garbage bags", "trash bag", "trash bags"], targetPerPerson: 10 },
  { id: "dish-soap", name: "Dish soap", category: "Kitchen", unit: "bottles", aliases: ["dish soap", "dishwashing liquid"], targetPerPerson: 1 },
  { id: "hand-soap", name: "Hand soap", category: "Bathroom", unit: "bottles", aliases: ["hand soap", "hand wash"], targetPerPerson: 1 },
  { id: "kitchen-sponges", name: "Kitchen sponges", category: "Kitchen", unit: "sponges", aliases: ["kitchen sponge", "kitchen sponges", "sponge", "sponges"], targetPerPerson: 2 },
  { id: "all-purpose-cleaner", name: "Floor/all-purpose cleaner", category: "Cleaning", unit: "bottles", aliases: ["floor cleaner", "all purpose cleaner", "all-purpose cleaner"], targetPerPerson: 1 },
  { id: "laundry-detergent", name: "Laundry detergent", category: "Laundry", unit: "bottles", aliases: ["laundry detergent", "detergent"], targetPerPerson: 1 },
];

export function clampHouseholdSize(value: number): number {
  return Math.min(5, Math.max(1, Math.round(Number.isFinite(value) ? value : 1)));
}

export function starterPackTarget(definition: StarterPackDefinition, householdSize: number): number {
  return definition.targetPerPerson * clampHouseholdSize(householdSize);
}

export function createStarterPackDrafts(
  householdSize: number,
  inventory: InventoryItem[],
  householdId: string,
): StarterPackDraft[] {
  const size = clampHouseholdSize(householdSize);
  return HOUSEHOLD_ESSENTIALS_PACK.map((definition) => {
    const target = starterPackTarget(definition, size);
    const tracked = isStarterPackItemTracked(definition, inventory, householdId);
    return {
      definition,
      selected: !tracked,
      actualQuantity: 0,
      lowThreshold: Math.max(1, Math.ceil(target * 0.4)),
      parLevel: target,
      thresholdEdited: false,
      targetEdited: false,
    };
  });
}

export function normalizeInventoryName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b\d+\s*(?:pack|packs|count|ct)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)
    .join(" ");
}

export function isStarterPackItemTracked(
  definition: StarterPackDefinition,
  inventory: InventoryItem[],
  householdId: string,
): boolean {
  const names = new Set(definition.aliases.map(normalizeInventoryName));
  return inventory.some((item) => item.householdId === householdId && names.has(normalizeInventoryName(item.name)));
}

export function getStarterPackCandidates(
  drafts: StarterPackDraft[],
  inventory: InventoryItem[],
  householdId: string,
  addedIds: ReadonlySet<string>,
): StarterPackDraft[] {
  return drafts.filter((draft) =>
    draft.selected
    && !addedIds.has(draft.definition.id)
    && !isStarterPackItemTracked(draft.definition, inventory, householdId)
  );
}

export async function processStarterPackBatch<T>(
  candidates: StarterPackDraft[],
  createOne: (draft: StarterPackDraft) => Promise<T>,
): Promise<StarterPackBatchResult> {
  const result: StarterPackBatchResult = { createdIds: [], failures: [] };
  for (const draft of candidates) {
    try {
      await createOne(draft);
      result.createdIds.push(draft.definition.id);
    } catch (error) {
      result.failures.push({ id: draft.definition.id, error });
    }
  }
  return result;
}

export function updateDraftForHouseholdSize(
  draft: StarterPackDraft,
  householdSize: number,
): StarterPackDraft {
  const target = starterPackTarget(draft.definition, householdSize);
  return {
    ...draft,
    lowThreshold: draft.thresholdEdited ? draft.lowThreshold : Math.max(1, Math.ceil(target * 0.4)),
    parLevel: draft.targetEdited ? draft.parLevel : target,
  };
}

export function isStarterPackDraftValid(draft: StarterPackDraft): boolean {
  const values = [draft.actualQuantity, draft.lowThreshold, draft.parLevel];
  return values.every((value) =>
    Number.isFinite(value)
    && value >= 0
    && value <= 100000
    && Math.abs(value * 1000 - Math.round(value * 1000)) < 0.00001
  ) && draft.lowThreshold <= draft.parLevel;
}
