import type { InventoryEvent } from "@workspace/api-client-react";

export type ActivityFilter = "all" | "restocked" | "consumed" | "adjusted";

const filterableTypes: Record<Exclude<ActivityFilter, "all">, ReadonlySet<string>> = {
  restocked: new Set(["purchased", "restocked", "restock"]),
  consumed: new Set(["consumed", "consume"]),
  adjusted: new Set(["updated", "update"]),
};

export function activityFilterForType(eventType: string): Exclude<ActivityFilter, "all"> | null {
  const type = eventType.toLowerCase();
  for (const [filter, types] of Object.entries(filterableTypes) as [Exclude<ActivityFilter, "all">, ReadonlySet<string>][]) {
    if (types.has(type)) return filter;
  }
  return null;
}

export function filterActivityEvents(events: InventoryEvent[], filter: ActivityFilter): InventoryEvent[] {
  if (filter === "all") return events;
  return events.filter((event) => activityFilterForType(event.eventType) === filter);
}

export type ActivityDayGroup = {
  key: string;
  date: Date | null;
  events: InventoryEvent[];
};

export function groupActivityByLocalDate(events: InventoryEvent[]): ActivityDayGroup[] {
  const groups = new Map<string, ActivityDayGroup>();
  for (const event of events) {
    const eventDate = new Date(event.createdAt);
    const validDate = Number.isNaN(eventDate.getTime()) ? null : eventDate;
    const key = validDate
      ? `${validDate.getFullYear()}-${String(validDate.getMonth() + 1).padStart(2, "0")}-${String(validDate.getDate()).padStart(2, "0")}`
      : "unknown-date";
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        date: validDate ? new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate()) : null,
        events: [],
      };
      groups.set(key, group);
    }
    group.events.push(event);
  }
  return [...groups.values()];
}
