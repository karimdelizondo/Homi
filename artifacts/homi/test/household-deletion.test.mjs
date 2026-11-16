import test from "node:test";
import assert from "node:assert/strict";
import { afterHouseholdDeletion } from "../src/lib/household-state.ts";

const household = (id) => ({ id, name: id, currency: "CAD", role: "admin", createdAt: "", canDelete: true });

test("after deletion, selects an existing household instead of the deleted one", () => {
  const state = afterHouseholdDeletion(
    [household("kitchen"), household("bedroom")],
    "kitchen",
    "kitchen",
  );
  assert.deepEqual(state.households.map((item) => item.id), ["bedroom"]);
  assert.equal(state.selectedHouseholdId, "bedroom");
});

test("after deleting the last household, clears selection and returns an empty list", () => {
  const state = afterHouseholdDeletion([household("only-home")], "only-home", "only-home");
  assert.deepEqual(state.households, []);
  assert.equal(state.selectedHouseholdId, null);
});

test("preserves a different still-valid household selection", () => {
  const state = afterHouseholdDeletion(
    [household("current"), household("next")],
    "current",
    "next",
  );
  assert.equal(state.selectedHouseholdId, "next");
});
