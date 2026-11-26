export const HOUSEHOLD_TIME_ZONE = "America/Edmonton";

export interface HouseholdMonthWindow {
  monthKey: string;
  monthLabel: string;
  startsAt: string;
  endsAt: string;
}

export interface RecordedPurchase {
  household_id: string;
  total_cents: number | string;
  created_at: string;
}

export interface MonthlyPurchaseBudgetSummary {
  monthKey: string;
  monthLabel: string;
  spentCents: number;
  monthlyLimitCents: number | null;
  remainingCents: number | null;
  overBudgetCents: number;
  limitAvailable: boolean;
}

function zonedParts(value: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: HOUSEHOLD_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, Number(part)]));
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function utcForLocalMidnight(year: number, month: number, day: number): Date {
  const utcGuess = new Date(Date.UTC(year, month - 1, day));
  const local = zonedParts(utcGuess);
  const localAsUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  return new Date(utcGuess.getTime() - (localAsUtc - utcGuess.getTime()));
}

export function getHouseholdMonthWindow(now = new Date()): HouseholdMonthWindow {
  if (!Number.isFinite(now.getTime())) throw new RangeError("A valid current date is required.");
  const current = zonedParts(now);
  const nextYear = current.month === 12 ? current.year + 1 : current.year;
  const nextMonth = current.month === 12 ? 1 : current.month + 1;
  const monthLabel = new Intl.DateTimeFormat("en-CA", {
    timeZone: HOUSEHOLD_TIME_ZONE,
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(current.year, current.month - 1, 15, 12)));

  return {
    monthKey: `${current.year}-${String(current.month).padStart(2, "0")}`,
    monthLabel,
    startsAt: utcForLocalMidnight(current.year, current.month, 1).toISOString(),
    endsAt: utcForLocalMidnight(nextYear, nextMonth, 1).toISOString(),
  };
}

export function summarizeMonthlyPurchaseRecords(input: {
  householdId: string;
  records: readonly RecordedPurchase[];
  window: HouseholdMonthWindow;
  monthlyLimitCents: number | null;
  limitAvailable: boolean;
}): MonthlyPurchaseBudgetSummary {
  const start = Date.parse(input.window.startsAt);
  const end = Date.parse(input.window.endsAt);
  let spentCents = 0;

  for (const record of input.records) {
    if (record.household_id !== input.householdId) continue;
    const createdAt = Date.parse(record.created_at);
    if (!Number.isFinite(createdAt)) {
      throw new TypeError("A recorded purchase has an invalid creation date.");
    }
    if (createdAt < start || createdAt >= end) continue;

    const cents = Number(record.total_cents);
    if (!Number.isSafeInteger(cents) || cents < 0) {
      throw new TypeError("A recorded purchase has an invalid total.");
    }
    spentCents += cents;
    if (!Number.isSafeInteger(spentCents)) {
      throw new RangeError("The household purchase total is outside the supported range.");
    }
  }

  const monthlyLimitCents = input.monthlyLimitCents;
  if (
    monthlyLimitCents !== null
    && (!Number.isSafeInteger(monthlyLimitCents) || monthlyLimitCents < 1)
  ) {
    throw new TypeError("The saved household monthly limit is invalid.");
  }

  return {
    monthKey: input.window.monthKey,
    monthLabel: input.window.monthLabel,
    spentCents,
    monthlyLimitCents,
    remainingCents: monthlyLimitCents === null
      ? null
      : Math.max(0, monthlyLimitCents - spentCents),
    overBudgetCents: monthlyLimitCents === null
      ? 0
      : Math.max(0, spentCents - monthlyLimitCents),
    limitAvailable: input.limitAvailable,
  };
}
