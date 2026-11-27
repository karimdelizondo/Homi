export type ContributionAllocation = {
  userId: string;
  amountCents: number;
  displayName?: string;
};

export type ContributionRecord = {
  userId: string;
  amountCents: number;
  currencyCode: string;
  status: string;
};

export type ContributionReadiness = {
  ready: boolean;
  requiredCount: number;
  paidCount: number;
  entries: Array<{
    allocation: ContributionAllocation;
    status: "paid" | "pending" | "failed" | "cancelled" | "not_started" | "invalid";
  }>;
};

export function getContributionReadiness(
  totalCents: number,
  allocations: ContributionAllocation[],
  contributions: ContributionRecord[],
): ContributionReadiness {
  const validAllocations = Number.isSafeInteger(totalCents)
    && totalCents > 0
    && allocations.length > 0
    && allocations.length <= 5
    && allocations.every((allocation) =>
      Number.isSafeInteger(allocation.amountCents) && allocation.amountCents >= 0
    )
    && new Set(allocations.map((allocation) => allocation.userId)).size === allocations.length
    && allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0) === totalCents;

  const entries = allocations.map((allocation) => {
    if (!validAllocations) return { allocation, status: "invalid" as const };
    if (allocation.amountCents === 0) return { allocation, status: "paid" as const };

    const contribution = contributions.find((entry) => entry.userId === allocation.userId);
    if (!contribution || contribution.amountCents !== allocation.amountCents || contribution.currencyCode !== "CAD") {
      return { allocation, status: "not_started" as const };
    }
    if (contribution.status === "paid_test") return { allocation, status: "paid" as const };
    if (contribution.status === "pending_test") return { allocation, status: "pending" as const };
    if (contribution.status === "failed_test") return { allocation, status: "failed" as const };
    if (contribution.status === "cancelled_test") return { allocation, status: "cancelled" as const };
    return { allocation, status: "invalid" as const };
  });
  const requiredCount = allocations.filter((allocation) => allocation.amountCents > 0).length;
  const paidCount = entries.filter((entry) => entry.status === "paid").length
    - allocations.filter((allocation) => allocation.amountCents === 0).length;

  return {
    ready: validAllocations && entries.every((entry) => entry.status === "paid"),
    requiredCount,
    paidCount: Math.max(0, paidCount),
    entries,
  };
}
