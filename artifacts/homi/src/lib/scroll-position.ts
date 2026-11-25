const positions = new Map<string, number>();

export function scrollPositionKey(userId: string | null, householdId: string | undefined, route: string): string | null {
  if (!userId || !householdId) return null;
  return `${userId}:${householdId}:${route}`;
}

export function saveScrollPosition(key: string | null, position: number): void {
  if (!key || !Number.isFinite(position)) return;
  positions.set(key, Math.max(0, position));
}

export function getScrollPosition(key: string | null): number {
  return key ? positions.get(key) ?? 0 : 0;
}

export function clearScrollPositionsForUser(userId: string): void {
  for (const key of positions.keys()) {
    if (key.startsWith(`${userId}:`)) positions.delete(key);
  }
}
