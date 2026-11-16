import type { Household } from '@workspace/api-client-react';

export function afterHouseholdDeletion(
  households: Household[] | undefined,
  deletedHouseholdId: string,
  selectedHouseholdId: string | null,
) {
  const remaining = (households ?? []).filter((household) => household.id !== deletedHouseholdId);
  const selected = remaining.some((household) => household.id === selectedHouseholdId)
    ? selectedHouseholdId
    : remaining[0]?.id ?? null;
  return { households: remaining, selectedHouseholdId: selected };
}
