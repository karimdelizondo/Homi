import assert from "node:assert/strict";
import test from "node:test";
import { hasAllPurchaseContributions } from "../src/lib/purchase-contribution-gate.ts";

const shares = [
  { userId: "member-a", amountCents: 500 },
  { userId: "member-b", amountCents: 500 },
];
const paid = (userId: string, amountCents = 500) => ({
  userId,
  amountCents,
  currencyCode: "CAD",
  status: "paid_test",
});

test("server contribution gate rejects a partially paid household split", () => {
  assert.equal(hasAllPurchaseContributions(1000, shares, [paid("member-a")]), false);
});

test("server contribution gate accepts exact paid Test Mode shares only", () => {
  assert.equal(hasAllPurchaseContributions(1000, shares, [
    paid("member-a"),
    paid("member-b"),
  ]), true);
  for (const row of [
    { ...paid("member-b"), status: "pending_test" },
    { ...paid("member-b"), status: "failed_test" },
    { ...paid("member-b"), status: "cancelled_test" },
    paid("member-b", 499),
    { ...paid("member-b"), currencyCode: "USD" },
  ]) {
    assert.equal(hasAllPurchaseContributions(1000, shares, [paid("member-a"), row]), false);
  }
});

test("server contribution gate accepts zero shares but rejects incomplete or duplicated allocations", () => {
  assert.equal(hasAllPurchaseContributions(1000, [
    { userId: "member-a", amountCents: 1000 },
    { userId: "member-b", amountCents: 0 },
  ], [paid("member-a", 1000)]), true);
  assert.equal(hasAllPurchaseContributions(1001, shares, [
    paid("member-a"),
    paid("member-b"),
  ]), false);
  assert.equal(hasAllPurchaseContributions(1000, [
    { userId: "member-a", amountCents: 500 },
    { userId: "member-a", amountCents: 500 },
  ], [paid("member-a")]), false);
});
