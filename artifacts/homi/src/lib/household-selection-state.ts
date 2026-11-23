import { getListHouseholdsQueryKey } from '@workspace/api-client-react';

export const LEGACY_HOUSEHOLD_SELECTION_KEY = 'homi.household';
const USER_SELECTION_PREFIX = 'homi.household:';

export interface SelectionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface HouseholdSelectionCandidate {
  householdId: string | null;
  source: 'user' | 'legacy' | 'none' | 'pending';
}

export function householdSelectionStorageKey(userId: string): string {
  return `${USER_SELECTION_PREFIX}${userId}`;
}

export function householdMembershipQueryKey(userId: string | null | undefined) {
  return [...getListHouseholdsQueryKey(), 'member', userId ?? 'signed-out'];
}

export function associateLegacyHouseholdSelection(
  userId: string,
  storage: SelectionStorage,
): string | null {
  const key = householdSelectionStorageKey(userId);
  const existing = storage.getItem(key);
  const legacy = storage.getItem(LEGACY_HOUSEHOLD_SELECTION_KEY);
  if (existing !== null) {
    if (legacy !== null) storage.removeItem(LEGACY_HOUSEHOLD_SELECTION_KEY);
    return existing || null;
  }
  if (!legacy) return null;

  // Bind the old unscoped value to the authenticated user before any async
  // membership request can fail or the user can switch accounts. It is still
  // only displayed after that user's memberships validate it.
  storage.setItem(key, legacy);
  storage.removeItem(LEGACY_HOUSEHOLD_SELECTION_KEY);
  return legacy;
}

export function readHouseholdSelectionCandidate(
  userId: string,
  storage: SelectionStorage,
): HouseholdSelectionCandidate {
  const userSelection = storage.getItem(householdSelectionStorageKey(userId));
  if (userSelection !== null) {
    if (storage.getItem(LEGACY_HOUSEHOLD_SELECTION_KEY) !== null) {
      storage.removeItem(LEGACY_HOUSEHOLD_SELECTION_KEY);
    }
    return { householdId: userSelection || null, source: 'user' };
  }
  const legacySelection = associateLegacyHouseholdSelection(userId, storage);
  return legacySelection
    ? { householdId: legacySelection, source: 'legacy' }
    : { householdId: null, source: 'none' };
}

export function resolveHouseholdSelection(
  candidate: HouseholdSelectionCandidate | string | null,
  householdIds: readonly string[],
): string | null {
  const candidateId = typeof candidate === 'string' ? candidate : candidate?.householdId ?? null;
  return (candidateId && householdIds.includes(candidateId) ? candidateId : null)
    ?? householdIds[0]
    ?? null;
}

export function persistHouseholdSelection(
  userId: string,
  householdId: string | null,
  storage: SelectionStorage,
): void {
  const key = householdSelectionStorageKey(userId);
  if (householdId) storage.setItem(key, householdId);
  else storage.removeItem(key);
  storage.removeItem(LEGACY_HOUSEHOLD_SELECTION_KEY);
}
