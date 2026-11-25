import assert from "node:assert/strict";
import test from "node:test";
import type { InventoryItem } from "@workspace/api-client-react";
import {
  clampHouseholdSize,
  createStarterPackDrafts,
  getStarterPackCandidates,
  HOUSEHOLD_ESSENTIALS_PACK,
  isStarterPackDraftValid,
  isStarterPackItemTracked,
  normalizeInventoryName,
  processStarterPackBatch,
  starterPackTarget,
  updateDraftForHouseholdSize,
} from "../src/lib/household-starter-pack";

function item(name: string, overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: `item-${name}`,
    householdId: "home-a",
    name,
    category: "Kitchen",
    quantity: 0,
    unit: "units",
    lowThreshold: 1,
    parLevel: 2,
    runningLow: false,
    updatedAt: "2026-01-01T00:00:00Z",
    source: "manual",
    version: 1,
    ...overrides,
  };
}

test("starter pack offers the eight requested shared essentials with illustrative size-based targets", () => {
  assert.equal(HOUSEHOLD_ESSENTIALS_PACK.length, 8);
  assert.deepEqual(HOUSEHOLD_ESSENTIALS_PACK.map((entry) => entry.name), [
    "Toilet paper", "Paper towels", "Garbage bags", "Dish soap",
    "Hand soap", "Kitchen sponges", "Floor/all-purpose cleaner", "Laundry detergent",
  ]);
  assert.equal(starterPackTarget(HOUSEHOLD_ESSENTIALS_PACK[0], 1), 8);
  assert.equal(starterPackTarget(HOUSEHOLD_ESSENTIALS_PACK[0], 3), 24);
  assert.equal(clampHouseholdSize(0), 1);
  assert.equal(clampHouseholdSize(8), 5);
});

test("new starter items never assume actual stock and tracked items are deselected", () => {
  const drafts = createStarterPackDrafts(2, [item("Kitchen sponge")], "home-a");
  assert.equal(drafts.length, 8);
  assert.ok(drafts.every((draft) => draft.actualQuantity === 0));
  assert.equal(drafts.find((draft) => draft.definition.id === "kitchen-sponges")?.selected, false);
  assert.equal(drafts.find((draft) => draft.definition.id === "dish-soap")?.selected, true);
  assert.equal(drafts.find((draft) => draft.definition.id === "toilet-paper")?.parLevel, 16);
});

test("normalized aliases prevent repeat items without crossing household data", () => {
  const garbage = HOUSEHOLD_ESSENTIALS_PACK.find((entry) => entry.id === "garbage-bags")!;
  assert.equal(isStarterPackItemTracked(garbage, [item("Trash bags")], "home-a"), true);
  assert.equal(isStarterPackItemTracked(garbage, [item("Trash bags", { householdId: "home-b" })], "home-a"), false);
  assert.equal(normalizeInventoryName("Kitchen sponges (12 pack)"), "kitchen sponge");
});

test("partial failures can be retried without resubmitting successful or already tracked items", () => {
  const inventory = [item("Dish soap")];
  const drafts = createStarterPackDrafts(2, inventory, "home-a");
  const added = new Set(["toilet-paper"]);
  const candidates = getStarterPackCandidates(drafts, inventory, "home-a", added);
  assert.equal(candidates.some((draft) => draft.definition.id === "dish-soap"), false);
  assert.equal(candidates.some((draft) => draft.definition.id === "toilet-paper"), false);
  assert.equal(candidates.length, 6);
});

test("batch creation continues after one mocked failure and returns per-item outcomes", async () => {
  const drafts = createStarterPackDrafts(1, [], "home-a").slice(0, 3);
  const calls: string[] = [];
  const result = await processStarterPackBatch(drafts, async (draft) => {
    calls.push(draft.definition.id);
    if (draft.definition.id === "paper-towels") throw new Error("temporary failure");
    return { ok: true };
  });
  assert.deepEqual(calls, ["toilet-paper", "paper-towels", "garbage-bags"]);
  assert.deepEqual(result.createdIds, ["toilet-paper", "garbage-bags"]);
  assert.deepEqual(result.failures.map((failure) => failure.id), ["paper-towels"]);
});

test("household size changes update only untouched illustrative defaults", () => {
  const draft = createStarterPackDrafts(1, [], "home-a")[0];
  const edited = updateDraftForHouseholdSize({
    ...draft,
    lowThreshold: 2,
    thresholdEdited: true,
    parLevel: 11,
    targetEdited: true,
  }, 4);
  assert.equal(edited.lowThreshold, 2);
  assert.equal(edited.parLevel, 11);
  assert.equal(updateDraftForHouseholdSize(draft, 4).parLevel, 32);
});

test("starter pack validation rejects invalid precision, out-of-range values, and inverted thresholds", () => {
  const draft = createStarterPackDrafts(1, [], "home-a")[0];
  assert.equal(isStarterPackDraftValid(draft), true);
  assert.equal(isStarterPackDraftValid({ ...draft, actualQuantity: 1.0001 }), false);
  assert.equal(isStarterPackDraftValid({ ...draft, actualQuantity: -1 }), false);
  assert.equal(isStarterPackDraftValid({ ...draft, lowThreshold: draft.parLevel + 1 }), false);
});
