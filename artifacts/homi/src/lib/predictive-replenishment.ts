import type { InventoryEvent, InventoryItem } from "@workspace/api-client-react";

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 90;
const MIN_EVENTS = 3;
const MIN_OBSERVATION_DAYS = 14;

export type ReplenishmentForecast =
  | {
      item: InventoryItem;
      status: "out";
      estimatedDaysRemaining: 0;
      dailyUse: null;
      eventCount: 0;
      observationDays: 0;
      lastConsumedAt: null;
    }
  | {
      item: InventoryItem;
      status: "forecast";
      estimatedDaysRemaining: number;
      dailyUse: number;
      eventCount: number;
      observationDays: number;
      lastConsumedAt: string;
    }
  | {
      item: InventoryItem;
      status: "insufficient";
      estimatedDaysRemaining: null;
      dailyUse: null;
      eventCount: number;
      observationDays: number;
      lastConsumedAt: string | null;
    }
  | {
      item: InventoryItem;
      status: "invalid";
      estimatedDaysRemaining: null;
      dailyUse: null;
      eventCount: 0;
      observationDays: 0;
      lastConsumedAt: null;
    };

function normalizeName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .split(/\s+/).map((word) => word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word).join(" ");
}

function normalizeUnit(value: string): string {
  const normalized = value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
  if (!normalized) return "";
  return normalized.length > 3 && normalized.endsWith("s") && !normalized.endsWith("ss")
    ? normalized.slice(0, -1)
    : normalized;
}

function isConsumption(event: InventoryEvent): boolean {
  const type = event.eventType.trim().toLowerCase();
  return (type === "consumed" || type === "consume")
    && Number.isFinite(event.delta)
    && event.delta < 0;
}

export function calculateReplenishmentForecasts(
  inventory: InventoryItem[],
  events: InventoryEvent[],
  now = new Date(),
): ReplenishmentForecast[] {
  const nowMs = now.getTime();
  const recentEvents = events.filter((event) => {
    const timestamp = Date.parse(event.createdAt);
    return Number.isFinite(timestamp) && timestamp <= nowMs && timestamp >= nowMs - LOOKBACK_DAYS * DAY_MS;
  });
  const itemNameCounts = new Map<string, number>();
  for (const item of inventory) {
    const name = normalizeName(item.name);
    itemNameCounts.set(name, (itemNameCounts.get(name) ?? 0) + 1);
  }

  return inventory.map((item): ReplenishmentForecast => {
    const quantity = Number(item.quantity);
    if (quantity === 0) {
      return {
        item, status: "out", estimatedDaysRemaining: 0,
        dailyUse: null, eventCount: 0, observationDays: 0, lastConsumedAt: null,
      };
    }
    if (!Number.isFinite(quantity) || quantity < 0 || !normalizeUnit(item.unit)) {
      return {
        item, status: "invalid", estimatedDaysRemaining: null,
        dailyUse: null, eventCount: 0, observationDays: 0, lastConsumedAt: null,
      };
    }
    const normalizedName = normalizeName(item.name);
    if (!normalizedName || itemNameCounts.get(normalizedName) !== 1) {
      return {
        item, status: "insufficient", estimatedDaysRemaining: null,
        dailyUse: null, eventCount: 0, observationDays: 0, lastConsumedAt: null,
      };
    }
    const matching = recentEvents
      .filter((event) => isConsumption(event)
        && normalizeName(event.itemName) === normalizedName
        && normalizeUnit(event.unit) === normalizeUnit(item.unit))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const firstAt = matching[0] ? Date.parse(matching[0].createdAt) : NaN;
    const lastEvent = matching.at(-1);
    const lastAt = lastEvent ? Date.parse(lastEvent.createdAt) : NaN;
    const observationDays = matching.length >= 2 && Number.isFinite(firstAt) && Number.isFinite(lastAt)
      ? Math.floor((lastAt - firstAt) / DAY_MS)
      : 0;
    if (matching.length < MIN_EVENTS || observationDays < MIN_OBSERVATION_DAYS) {
      return {
        item, status: "insufficient", estimatedDaysRemaining: null,
        dailyUse: null, eventCount: matching.length, observationDays,
        lastConsumedAt: lastEvent?.createdAt ?? null,
      };
    }
    const consumed = matching.reduce((total, event) => total + Math.abs(event.delta), 0);
    const dailyUse = consumed / observationDays;
    if (!Number.isFinite(dailyUse) || dailyUse <= 0) {
      return {
        item, status: "invalid", estimatedDaysRemaining: null,
        dailyUse: null, eventCount: 0, observationDays: 0, lastConsumedAt: null,
      };
    }
    return {
      item, status: "forecast",
      estimatedDaysRemaining: Math.max(1, Math.ceil(quantity / dailyUse)),
      dailyUse,
      eventCount: matching.length,
      observationDays,
      lastConsumedAt: lastEvent!.createdAt,
    };
  }).sort((a, b) => {
    const aDays = a.status === "out" ? 0 : a.status === "forecast" ? a.estimatedDaysRemaining : Number.POSITIVE_INFINITY;
    const bDays = b.status === "out" ? 0 : b.status === "forecast" ? b.estimatedDaysRemaining : Number.POSITIVE_INFINITY;
    return aDays - bDays || a.item.name.localeCompare(b.item.name);
  });
}
