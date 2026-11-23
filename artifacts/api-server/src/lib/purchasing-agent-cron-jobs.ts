import type { SupabaseClient } from "@supabase/supabase-js";
import { buildLowStockSuggestions } from "./purchasing-agent";
import {
  householdLocalDate,
  householdLocalHour,
  type PurchasingAgentCronJob,
} from "./purchasing-agent-cron";

const RECENT_ORDER_DAYS = 7;
const CONSUMPTION_DAYS = 30;
const HOUSEHOLD_BATCH_SIZE = 10;

type Household = { id: string; timezone: string };

export type CronWorkResult = {
  householdsProcessed: number;
  itemsCreated: number;
  failures: number;
};

function assertQuerySucceeded(error: { code?: string } | null): void {
  if (error) throw new Error(`cron database query failed (${error.code ?? "unknown"})`);
}

async function getHouseholds(db: SupabaseClient): Promise<Household[]> {
  const { data, error } = await db.from("households").select("id,timezone").order("id").limit(10000);
  assertQuerySucceeded(error);
  return (data ?? []) as Household[];
}

/**
 * Uses the same low-stock/par-level algorithm as the interactive Purchasing
 * Agent, while filtering items with active proposals or orders in the last week.
 */
export async function getLowStockItems(
  db: SupabaseClient,
  householdId: string,
  now: Date,
) {
  const recentCutoff = new Date(now.getTime() - RECENT_ORDER_DAYS * 86400000).toISOString();
  const consumptionCutoff = new Date(now.getTime() - CONSUMPTION_DAYS * 86400000).toISOString();
  const [inventory, consumption, activeProposals, recentAgentOrders, recentMockOrders] = await Promise.all([
    db.from("inventory_items")
      .select("id,name,category,quantity,unit,low_threshold,par_level,running_low")
      .eq("household_id", householdId).order("name").limit(200),
    db.from("inventory_events")
      .select("item_id,delta").eq("household_id", householdId)
      .eq("event_type", "consumed").gte("created_at", consumptionCutoff).limit(5000),
    db.from("homi_agent_proposals")
      .select("id").eq("household_id", householdId)
      .in("status", ["pending_admin_authorization", "authorized"]).limit(200),
    db.from("homi_agent_orders")
      .select("proposal_id").eq("household_id", householdId)
      .gte("created_at", recentCutoff).limit(500),
    db.from("mock_orders")
      .select("proposal_id").eq("household_id", householdId)
      .gte("created_at", recentCutoff).limit(500),
  ]);
  for (const result of [inventory, consumption, activeProposals, recentAgentOrders, recentMockOrders]) {
    assertQuerySucceeded(result.error);
  }

  const proposalIds = [
    ...(activeProposals.data ?? []).map((row: any) => row.id),
    ...(recentAgentOrders.data ?? []).map((row: any) => row.proposal_id),
  ];
  const recentPurchaseProposalIds = (recentMockOrders.data ?? []).map((row: any) => row.proposal_id);
  const [activeLines, recentPurchaseProposals] = await Promise.all([
    proposalIds.length
      ? db.from("homi_agent_proposal_lines").select("inventory_item_id")
        .eq("household_id", householdId).in("proposal_id", proposalIds).limit(2000)
      : Promise.resolve({ data: [], error: null }),
    recentPurchaseProposalIds.length
      ? db.from("purchase_proposals").select("item_id")
        .eq("household_id", householdId).in("id", recentPurchaseProposalIds).limit(500)
      : Promise.resolve({ data: [], error: null }),
  ]);
  assertQuerySucceeded(activeLines.error);
  assertQuerySucceeded(recentPurchaseProposals.error);
  const suppressedIds = new Set<string>([
    ...(activeLines.data ?? []).map((row: any) => row.inventory_item_id),
    ...(recentPurchaseProposals.data ?? []).map((row: any) => row.item_id),
  ]);

  const openSuggestions = await db.from("shelf_suggestions")
    .select("shelf_item_id").eq("household_id", householdId).eq("status", "open").limit(200);
  assertQuerySucceeded(openSuggestions.error);
  for (const row of openSuggestions.data ?? []) suppressedIds.add((row as any).shelf_item_id);

  return buildLowStockSuggestions(
    (inventory.data ?? []) as Array<{
      id: string; name: string; category: string; quantity: number | string; unit: string;
      low_threshold: number | string; par_level: number | string; running_low: boolean;
    }>,
    (consumption.data ?? []) as Array<{ item_id: string; delta: number | string }>,
    suppressedIds,
  );
}

export async function runHouseholdBatches<T extends { id: string }>(
  rows: T[],
  handler: (row: T) => Promise<number>,
  onFailure?: (row: T, error: unknown) => void,
): Promise<CronWorkResult> {
  let householdsProcessed = 0;
  let itemsCreated = 0;
  let failures = 0;
  for (let start = 0; start < rows.length; start += HOUSEHOLD_BATCH_SIZE) {
    const batch = rows.slice(start, start + HOUSEHOLD_BATCH_SIZE);
    const results = await Promise.all(batch.map(async (row) => {
      try {
        return { count: await handler(row), ok: true };
      } catch (error) {
        onFailure?.(row, error);
        return { count: 0, ok: false };
      }
    }));
    for (const result of results) {
      if (result.ok) {
        householdsProcessed += 1;
        itemsCreated += result.count;
      } else {
        failures += 1;
      }
    }
  }
  return { householdsProcessed, itemsCreated, failures };
}

async function scanHousehold(
  db: SupabaseClient,
  household: Household,
  runId: string,
  now: Date,
): Promise<number> {
  if (householdLocalHour(now, household.timezone) !== 8) return 0;
  const suggestions = await getLowStockItems(db, household.id, now);
  const { data, error } = await db.rpc("homi_cron_create_shelf_suggestions", {
    p_household_id: household.id,
    p_run_id: runId,
    p_local_day: householdLocalDate(now, household.timezone),
    p_suggestions: suggestions.map((suggestion) => ({
      shelf_item_id: suggestion.inventoryItemId,
      suggested_quantity: suggestion.suggestedQuantity,
    })),
  });
  assertQuerySucceeded(error);
  return Number(data ?? 0);
}

async function expireHousehold(
  db: SupabaseClient,
  household: Household,
  now: Date,
): Promise<number> {
  const { data, error } = await db.rpc("homi_cron_expire_household", {
    p_household_id: household.id,
    p_now: now.toISOString(),
  });
  assertQuerySucceeded(error);
  return 0;
}

async function rolloverHousehold(
  db: SupabaseClient,
  household: Household,
  now: Date,
): Promise<number> {
  const monthStartUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const { data, error } = await db.rpc("homi_cron_monthly_rollover_household", {
    p_household_id: household.id,
    p_month_start: monthStartUtc.toISOString().slice(0, 10),
    p_month_start_utc: monthStartUtc.toISOString(),
  });
  assertQuerySucceeded(error);
  return 0;
}

export async function runPurchasingAgentCronWork(
  db: SupabaseClient,
  job: PurchasingAgentCronJob,
  runId: string,
  now = new Date(),
  onHouseholdFailure?: (householdId: string, errorType: string) => void,
): Promise<CronWorkResult> {
  const households = await getHouseholds(db);
  const inBatches = (handler: (household: Household) => Promise<number>) =>
    runHouseholdBatches(households, handler, (household, error) => {
      onHouseholdFailure?.(household.id, error instanceof Error ? error.name : "Error");
    });
  if (job === "low-stock-scan") {
    return inBatches((household) => scanHousehold(db, household, runId, now));
  }
  if (job === "expire-stale") {
    return inBatches((household) => expireHousehold(db, household, now));
  }
  return inBatches((household) => rolloverHousehold(db, household, now));
}
