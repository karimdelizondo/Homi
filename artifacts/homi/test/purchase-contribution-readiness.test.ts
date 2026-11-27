import test from "node:test";
import assert from "node:assert/strict";
import { getContributionReadiness } from "../src/lib/purchase-contribution-readiness";

const allocations = [
  { userId: "member-a", displayName: "Ari", amountCents: 500 },
  { userId: "member-b", displayName: "Bea", amountCents: 500 },
];
const paidContribution = (userId: string, amountCents = 500) => ({
  userId,
  amountCents,
  currencyCode: "CAD",
  status: "paid_test",
});

test("purchase recording waits until every positive household share is paid", () => {
  const onePaid = getContributionReadiness(1000, allocations, [paidContribution("member-a")]);
  assert.equal(onePaid.ready, false);
  assert.equal(onePaid.requiredCount, 2);
  assert.equal(onePaid.paidCount, 1);
  assert.equal(onePaid.entries[1]?.status, "not_started");
});

test("all exact CAD Test Mode shares unlock the simulation", () => {
  const allPaid = getContributionReadiness(1000, allocations, [
    paidContribution("member-a"),
    paidContribution("member-b"),
  ]);
  assert.equal(allPaid.ready, true);
  assert.equal(allPaid.paidCount, 2);
});

test("pending, failed, cancelled, mismatched, and non-CAD shares do not unlock", () => {
  for (const contribution of [
    { ...paidContribution("member-a"), status: "pending_test" },
    { ...paidContribution("member-a"), status: "failed_test" },
    { ...paidContribution("member-a"), status: "cancelled_test" },
    paidContribution("member-a", 499),
    { ...paidContribution("member-a"), currencyCode: "USD" },
  ]) {
    const readiness = getContributionReadiness(1000, allocations, [
      contribution,
      paidContribution("member-b"),
    ]);
    assert.equal(readiness.ready, false);
  }
});

test("zero-value shares need no payment, but allocations must exactly match the proposal", () => {
  const zeroShareAllocations = [
    { userId: "member-a", amountCents: 1000 },
    { userId: "member-b", amountCents: 0 },
  ];
  const readiness = getContributionReadiness(1000, zeroShareAllocations, [paidContribution("member-a", 1000)]);
  assert.equal(readiness.ready, true);
  assert.equal(readiness.requiredCount, 1);
  assert.equal(readiness.paidCount, 1);

  assert.equal(getContributionReadiness(1001, allocations, [
    paidContribution("member-a"),
    paidContribution("member-b"),
  ]).ready, false);
  assert.equal(getContributionReadiness(1000, [], []).ready, false);
});
