import assert from "node:assert/strict";
import test from "node:test";
import type { InventoryEvent } from "@workspace/api-client-react";
import {
  activityFilterForType,
  filterActivityEvents,
  groupActivityByLocalDate,
} from "../src/lib/activity-filters";

function event(id: string, eventType: string, createdAt: string): InventoryEvent {
  return { id, itemName: `Item ${id}`, actorName: "Roommate", eventType, delta: 1, unit: "units", createdAt };
}

test("activity filters keep all event types under All and classify supported changes", () => {
  const events = [
    event("purchase", "purchased", "2026-11-25T12:00:00"),
    event("consume", "consumed", "2026-11-25T12:01:00"),
    event("update", "updated", "2026-11-25T12:02:00"),
    event("create", "created", "2026-11-25T12:03:00"),
    event("delete", "deleted", "2026-11-25T12:04:00"),
  ];

  assert.deepEqual(filterActivityEvents(events, "all"), events);
  assert.deepEqual(filterActivityEvents(events, "restocked").map(({ id }) => id), ["purchase"]);
  assert.deepEqual(filterActivityEvents(events, "consumed").map(({ id }) => id), ["consume"]);
  assert.deepEqual(filterActivityEvents(events, "adjusted").map(({ id }) => id), ["update"]);
  assert.equal(activityFilterForType("provider_specific_event"), null);
});

test("activity groups sort naturally by local calendar date and keep events together", () => {
  const first = new Date(2026, 10, 25, 9, 0).toISOString();
  const laterSameDay = new Date(2026, 10, 25, 17, 0).toISOString();
  const priorDay = new Date(2026, 10, 24, 18, 0).toISOString();
  const groups = groupActivityByLocalDate([
    event("one", "consumed", first),
    event("two", "updated", laterSameDay),
    event("three", "created", priorDay),
  ]);

  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.events.map(({ id }) => id)), [["one", "two"], ["three"]]);
  assert.ok(groups.every((group) => group.date instanceof Date));
});
