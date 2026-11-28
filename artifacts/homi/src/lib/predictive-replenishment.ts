import type { ConsumptionEvent, InventoryItem } from "@workspace/api-client-react";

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

function normalizeUnit(value: string): string {
  const normalized = value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
  if (!normalized) return "";
  return normalized.length > 3 && normalized.endsWith("s") && !normalized.endsWith("ss")
    ? normalized.slice(0, -1)
    : normalized;
}

function isConsumption(event: ConsumptionEvent): boolean {
  return Number.isFinite(event.delta)
    && event.delta < 0;
}

export function calculateReplenishmentForecasts(
  inventory: InventoryItem[],
  events: ConsumptionEvent[],
  now = new Date(),
): ReplenishmentForecast[] {
  const nowMs = now.getTime();
  const recentEvents = events.filter((event) => {
    const timestamp = Date.parse(event.createdAt);
    return Number.isFinite(timestamp) && timestamp <= nowMs && timestamp >= nowMs - LOOKBACK_DAYS * DAY_MS;
  });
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
    const matching = recentEvents
      .filter((event) => isConsumption(event)
        && event.itemId === item.id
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
