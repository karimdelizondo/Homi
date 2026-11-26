import assert from "node:assert/strict";
import test from "node:test";
import {
  getHouseholdMonthWindow,
  summarizeMonthlyPurchaseRecords,
  type RecordedPurchase,
} from "../src/lib/monthly-purchase-budget.ts";

const householdId = "6e4b2c1a-1234-4abc-8def-1234567890ab";
const otherHouseholdId = "7f5c3d2b-1234-4abc-8def-1234567890ab";

const order = (
  totalCents: number | string,
  createdAt: string,
  orderHouseholdId = householdId,
): RecordedPurchase => ({
  household_id: orderHouseholdId,
  total_cents: totalCents,
  created_at: createdAt,
});

test("Edmonton month boundaries follow local dates across UTC and daylight-saving changes", () => {
  const beforeEdmontonDecember = getHouseholdMonthWindow(new Date("2026-12-01T06:59:59.000Z"));
  assert.equal(beforeEdmontonDecember.monthKey, "2026-11");
  assert.equal(beforeEdmontonDecember.monthLabel, "November 2026");
  assert.equal(beforeEdmontonDecember.startsAt, "2026-11-01T06:00:00.000Z");
  assert.equal(beforeEdmontonDecember.endsAt, "2026-12-01T07:00:00.000Z");

  const march = getHouseholdMonthWindow(new Date("2026-03-15T12:00:00.000Z"));
  assert.equal(march.monthKey, "2026-03");
  assert.equal(march.startsAt, "2026-03-01T07:00:00.000Z");
  assert.equal(march.endsAt, "2026-04-01T06:00:00.000Z");
});

test("summary includes only selected-household records inside the local month", () => {
  const window = getHouseholdMonthWindow(new Date("2026-06-15T12:00:00.000Z"));
  const summary = summarizeMonthlyPurchaseRecords({
    householdId,
    window,
    monthlyLimitCents: 5000,
    limitAvailable: true,
    records: [
      order(1200, window.startsAt),
      order("800", "2026-06-20T18:00:00.000Z"),
      order(9999, "2026-06-20T18:00:00.000Z", otherHouseholdId),
      order(7777, "2026-06-01T05:59:59.999Z"),
      order(8888, window.endsAt),
    ],
  });

  assert.equal(summary.monthKey, "2026-06");
  assert.equal(summary.spentCents, 2000);
  assert.equal(summary.monthlyLimitCents, 5000);
  assert.equal(summary.remainingCents, 3000);
  assert.equal(summary.overBudgetCents, 0);
});

test("no saved limit still reports month spend without a remaining amount", () => {
  const window = getHouseholdMonthWindow(new Date("2026-06-15T12:00:00.000Z"));
  const summary = summarizeMonthlyPurchaseRecords({
    householdId,
    window,
    monthlyLimitCents: null,
    limitAvailable: true,
    records: [order(2100, "2026-06-20T18:00:00.000Z")],
  });

  assert.equal(summary.spentCents, 2100);
  assert.equal(summary.monthlyLimitCents, null);
  assert.equal(summary.remainingCents, null);
  assert.equal(summary.overBudgetCents, 0);
});

test("over-budget totals show the excess and clamp remaining to zero", () => {
  const window = getHouseholdMonthWindow(new Date("2026-06-15T12:00:00.000Z"));
  const summary = summarizeMonthlyPurchaseRecords({
    householdId,
    window,
    monthlyLimitCents: 5000,
    limitAvailable: true,
    records: [
      order(3200, "2026-06-10T18:00:00.000Z"),
      order(2500, "2026-06-20T18:00:00.000Z"),
    ],
  });

  assert.equal(summary.spentCents, 5700);
  assert.equal(summary.remainingCents, 0);
  assert.equal(summary.overBudgetCents, 700);
});

test("a fresh database read recalculates additions, edits, and deletions", () => {
  const window = getHouseholdMonthWindow(new Date("2026-06-15T12:00:00.000Z"));
  const calculate = (records: RecordedPurchase[]) => summarizeMonthlyPurchaseRecords({
    householdId,
    window,
    monthlyLimitCents: 5000,
    limitAvailable: true,
    records,
  }).spentCents;

  const initial = [order(1000, "2026-06-10T18:00:00.000Z")];
  assert.equal(calculate(initial), 1000);
  assert.equal(calculate([...initial, order(500, "2026-06-11T18:00:00.000Z")]), 1500);
  assert.equal(calculate([order(1200, "2026-06-10T18:00:00.000Z")]), 1200);
  assert.equal(calculate([]), 0);
});

test("invalid stored purchase amounts fail explicitly", () => {
  const window = getHouseholdMonthWindow(new Date("2026-06-15T12:00:00.000Z"));
  assert.throws(() => summarizeMonthlyPurchaseRecords({
    householdId,
    window,
    monthlyLimitCents: 5000,
    limitAvailable: true,
    records: [order("12.5", "2026-06-10T18:00:00.000Z")],
  }), /invalid total/i);
});
