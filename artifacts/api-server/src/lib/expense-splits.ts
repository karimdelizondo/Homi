export type ExpenseAllocation = { userId: string; amountCents: number };

export function assertExactEqualSplit(
  totalCents: number,
  allocations: ExpenseAllocation[],
): void {
  if (!Number.isSafeInteger(totalCents) || totalCents < 1 ||
    allocations.length < 1 || allocations.length > 5 ||
    allocations.some((allocation) => !Number.isSafeInteger(allocation.amountCents) || allocation.amountCents < 0)) {
    throw new Error("Invalid expense allocation data.");
  }
  const totalAllocated = allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0);
  const amounts = allocations.map((allocation) => allocation.amountCents);
  const difference = Math.max(...amounts) - Math.min(...amounts);
  if (totalAllocated !== totalCents || difference > 1 ||
    new Set(allocations.map((allocation) => allocation.userId)).size !== allocations.length) {
    throw new Error("Expense allocations do not form an exact equal split.");
  }
}
