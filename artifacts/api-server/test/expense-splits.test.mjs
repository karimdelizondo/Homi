import test from "node:test";
import assert from "node:assert/strict";
import { assertExactEqualSplit } from "../src/lib/expense-splits.ts";

test("a 2400-cent four-roommate estimate splits into four exact $6 shares", () => {
  assert.doesNotThrow(() => assertExactEqualSplit(2400, [
    { userId: "a", amountCents: 600 },
    { userId: "b", amountCents: 600 },
    { userId: "c", amountCents: 600 },
    { userId: "d", amountCents: 600 },
  ]));
});

test("odd cents differ by at most one and still sum exactly", () => {
  assert.doesNotThrow(() => assertExactEqualSplit(100, [
    { userId: "a", amountCents: 34 },
    { userId: "b", amountCents: 33 },
    { userId: "c", amountCents: 33 },
  ]));
});

test("rejects incorrect totals, uneven shares and duplicate member allocations", () => {
  assert.throws(() => assertExactEqualSplit(2400, [
    { userId: "a", amountCents: 600 },
    { userId: "b", amountCents: 601 },
  ]));
  assert.throws(() => assertExactEqualSplit(100, [
    { userId: "a", amountCents: 35 },
    { userId: "b", amountCents: 32 },
    { userId: "c", amountCents: 33 },
  ]));
  assert.throws(() => assertExactEqualSplit(100, [
    { userId: "a", amountCents: 50 },
    { userId: "a", amountCents: 50 },
  ]));
});
