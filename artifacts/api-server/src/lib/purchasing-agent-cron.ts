import { createHash, timingSafeEqual } from "node:crypto";

export const PURCHASING_AGENT_CRON_JOBS = [
  "low-stock-scan",
  "expire-stale",
  "monthly-rollover",
] as const;

export type PurchasingAgentCronJob = (typeof PURCHASING_AGENT_CRON_JOBS)[number];

/**
 * Hashing both bounded inputs gives timingSafeEqual equal-length buffers.
 * Oversized headers are mapped to a fixed invalid value before comparison.
 */
export function cronSecretMatches(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  const safeProvided = provided && provided.length <= 512 ? provided : "\u0000invalid-cron-secret";
  const safeExpected = expected && expected.length <= 512 ? expected : "\u0000missing-cron-secret";
  const providedDigest = createHash("sha256").update(safeProvided).digest();
  const expectedDigest = createHash("sha256").update(safeExpected).digest();
  const equal = timingSafeEqual(providedDigest, expectedDigest);
  return Boolean(provided && expected && provided.length <= 512 && expected.length <= 512 && equal);
}

function getTimeParts(date: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const result: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") result[part.type] = Number(part.value);
  }
  return result;
}

export function householdLocalHour(date: Date, timeZone: string): number {
  return getTimeParts(date, timeZone).hour!;
}

export function householdLocalDate(date: Date, timeZone: string): string {
  const parts = getTimeParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}
