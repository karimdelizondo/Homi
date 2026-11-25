import assert from "node:assert/strict";
import test from "node:test";
import type { InventoryEvent, InventoryItem } from "@workspace/api-client-react";
import { calculateReplenishmentForecasts } from "../src/lib/predictive-replenishment";

const now = new Date("2026-11-25T12:00:00.000Z");

function item(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: "item-1",
    householdId: "home-a",
    name: "Dish soap",
    category: "Kitchen",
    quantity: 6,
    unit: "bottles",
    lowThreshold: 1,
    parLevel: 4,
    runningLow: false,
    updatedAt: now.toISOString(),
    source: "manual",
    version: 1,
    ...overrides,
  };
}

function event(
  dayOffset: number,
  overrides: Partial<InventoryEvent> = {},
): InventoryEvent {
  return {
    id: `event-${dayOffset}`,
    itemName: "Dish soap",
    actorName: "Roommate",
    eventType: "consumed",
    delta: -1,
    unit: "bottles",
    createdAt: new Date(now.getTime() - dayOffset * 86400000).toISOString(),
    ...overrides,
  };
}

test("forecast is explainable and derives days remaining only from matching recorded consumption", () => {
  const result = calculateReplenishmentForecasts(
    [item()],
    [event(14), event(7), event(0)],
    now,
  )[0];
  assert.equal(result.status, "forecast");
  if (result.status !== "forecast") return;
  assert.equal(result.eventCount, 3);
  assert.equal(result.observationDays, 14);
  assert.equal(result.dailyUse, 3 / 14);
  assert.equal(result.estimatedDaysRemaining, 28);
  assert.equal(result.lastConsumedAt, event(0).createdAt);
});

test("restocks, simulated purchases, adjustments, positive consumption deltas, and mismatched units are ignored", () => {
  const result = calculateReplenishmentForecasts([item()], [
    event(21),
    event(14, { eventType: "purchased", delta: 12 }),
    event(7, { eventType: "adjusted", delta: -3 }),
    event(2, { delta: 1 }),
    event(0, { unit: "packages" }),
  ], now)[0];
  assert.equal(result.status, "insufficient");
  if (result.status === "insufficient") assert.equal(result.eventCount, 1);
});

test("forecast requires at least three events spanning fourteen days", () => {
  const tooFew = calculateReplenishmentForecasts([item()], [event(20), event(0)], now)[0];
  const tooShort = calculateReplenishmentForecasts([item()], [event(10), event(5), event(0)], now)[0];
  assert.equal(tooFew.status, "insufficient");
  assert.equal(tooShort.status, "insufficient");
});

test("zero stock is marked out now even without history and sorts before estimates", () => {
  const results = calculateReplenishmentForecasts([
    item({ id: "later", name: "Dish soap", quantity: 6 }),
    item({ id: "out", name: "Toilet paper", quantity: 0 }),
  ], [event(14), event(7), event(0)], now);
  assert.equal(results[0].status, "out");
  assert.equal(results[0].item.id, "out");
  assert.equal(results[0].estimatedDaysRemaining, 0);
});

test("missing, invalid, ambiguous, or incompatible data never yields an invented forecast", () => {
  const noHistory = calculateReplenishmentForecasts([item()], [], now)[0];
  const invalid = calculateReplenishmentForecasts([item({ quantity: Number.NaN })], [event(14), event(7), event(0)], now)[0];
  const noUnit = calculateReplenishmentForecasts([item({ unit: " " })], [event(14), event(7), event(0)], now)[0];
  const ambiguous = calculateReplenishmentForecasts([
    item({ id: "one" }), item({ id: "two" }),
  ], [event(14), event(7), event(0)], now);
  assert.equal(noHistory.status, "insufficient");
  assert.equal(invalid.status, "invalid");
  assert.equal(noUnit.status, "invalid");
  assert.ok(ambiguous.every((result) => result.status === "insufficient"));
});

test("future and older-than-window activity does not influence usage", () => {
  const result = calculateReplenishmentForecasts([item()], [
    event(100),
    event(50),
    event(-1),
  ], now)[0];
  assert.equal(result.status, "insufficient");
});

test("equivalent singular and plural names/units match, but households remain isolated by input scope", () => {
  const result = calculateReplenishmentForecasts(
    [item({ name: "Dish soaps", unit: "bottle" })],
    [event(14, { itemName: "Dish soap", unit: "bottles" }), event(7), event(0)],
    now,
  )[0];
  assert.equal(result.status, "forecast");
});
