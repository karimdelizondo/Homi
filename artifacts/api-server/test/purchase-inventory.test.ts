import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calculatePackageTotalCents,
  defaultUnitsPerPackage,
  inventoryIncrease,
  validatePurchasePackageTerms,
} from "../src/lib/purchase-inventory";

const root = new URL("../../../", import.meta.url);

test("known package contents match the requested inventory quantities", () => {
  assert.equal(defaultUnitsPerPackage("Dish soap"), 1);
  assert.equal(defaultUnitsPerPackage("Toilet paper"), 12);
  assert.equal(defaultUnitsPerPackage("Bathroom tissue"), 12);
  assert.equal(inventoryIncrease(1, defaultUnitsPerPackage("Dish soap")), 1);
  assert.equal(inventoryIncrease(2, defaultUnitsPerPackage("Dish soap")), 2);
  assert.equal(inventoryIncrease(1, defaultUnitsPerPackage("Toilet paper")), 12);
  assert.equal(inventoryIncrease(2, defaultUnitsPerPackage("Toilet paper")), 24);
});

test("package pricing scales in exact integer cents and rejects invalid quantities", () => {
  assert.equal(calculatePackageTotalCents(899, 1), 899);
  assert.equal(calculatePackageTotalCents(899, 2), 1798);
  assert.equal(calculatePackageTotalCents(0, 2), null);
  assert.equal(calculatePackageTotalCents(899, 1.5), null);
  assert.equal(calculatePackageTotalCents(10000000, 2), null);

  assert.equal(validatePurchasePackageTerms({
    itemName: "Dish soap",
    totalCents: 1798,
    packageCount: 2,
    unitsPerPackage: 1,
  }), null);
  assert.equal(validatePurchasePackageTerms({
    itemName: "Toilet paper",
    totalCents: 1798,
    packageCount: 2,
    unitsPerPackage: 12,
  }), null);
  assert.match(validatePurchasePackageTerms({
    itemName: "Toilet paper",
    totalCents: 1798,
    packageCount: 2,
    unitsPerPackage: 1,
  }) ?? "", /12 inventory units/i);
  assert.match(validatePurchasePackageTerms({
    itemName: "Dish soap",
    totalCents: 1799,
    packageCount: 2,
    unitsPerPackage: 1,
  }) ?? "", /divide evenly/i);
  assert.match(validatePurchasePackageTerms({
    itemName: "Other item",
    totalCents: 100,
    packageCount: 101,
    unitsPerPackage: 1,
  }) ?? "", /1 and 100 packages/i);
});

test("migration applies stock changes atomically and prevents duplicate increments", () => {
  const migration = readFileSync(
    new URL("supabase/migrations/016_m3_simulated_purchase_inventory.sql", root),
    "utf8",
  );
  const purchasesRoute = readFileSync(
    new URL("artifacts/api-server/src/routes/purchases.ts", root),
    "utf8",
  );
  const purchasePage = readFileSync(
    new URL("artifacts/homi/src/pages/purchases.tsx", root),
    "utf8",
  );
  const activityRoute = readFileSync(
    new URL("artifacts/api-server/src/routes/homi.ts", root),
    "utf8",
  );
  const contributionGateMigration = readFileSync(
    new URL("supabase/migrations/020_purchase_contribution_simulation_gate.sql", root),
    "utf8",
  );

  assert.match(migration, /add column package_count integer not null default 1/i);
  assert.match(migration, /add column units_per_package integer not null default 1/i);
  assert.match(migration, /add column inventory_unit text not null default 'units'/i);
  assert.match(migration, /add column inventory_units_added integer not null default 0/i);
  assert.match(migration, /units_per_package = case[\s\S]*?then 12[\s\S]*?else 1/i);
  assert.match(migration, /listed CAD price must match the estimated total/i);
  assert.match(migration, /homi_private\.require_member\(p_household_id, true\)/i);
  assert.match(migration, /where id = p_proposal_id and household_id = p_household_id\s+for update/i);
  assert.match(migration, /where proposal_id = p_proposal_id/i);
  assert.match(migration, /v_inventory_delta := v_proposal\.package_count \* v_proposal\.units_per_package/i);
  assert.match(migration, /where id = v_proposal\.item_id and household_id = p_household_id\s+for update/i);
  assert.match(migration, /v_item\.name is distinct from v_proposal\.item_name[\s\S]*?v_item\.unit is distinct from v_proposal\.inventory_unit/i);
  assert.match(migration, /update public\.inventory_items[\s\S]*?quantity = quantity \+ v_inventory_delta/i);
  assert.match(migration, /homi_private\.log_event\([\s\S]*?'simulated_purchase'/i);
  assert.match(migration, /grant execute on function public\.homi_record_simulated_purchase_and_update_inventory/i);
  assert.doesNotMatch(migration, /^\s*delete\s+from\s+public\./im);
  assert.doesNotMatch(migration, /grant\s+(insert|update|delete|all)\s+on\s+public\.inventory_items\s+to\s+authenticated/i);

  assert.match(contributionGateMigration, /public\.purchase_contributions/i);
  assert.match(contributionGateMigration, /before insert on public\.mock_orders/i);
  assert.match(contributionGateMigration, /v_allocated_total <> v_proposal\.estimated_total_cents/i);
  assert.match(contributionGateMigration, /allocation\.amount_cents > 0[\s\S]*?contribution\.amount_cents = allocation\.amount_cents[\s\S]*?contribution\.currency_code = 'CAD'[\s\S]*?contribution\.status = 'paid_test'/i);
  assert.match(contributionGateMigration, /set search_path = pg_catalog/i);
  assert.match(contributionGateMigration, /revoke all on function public\.homi_require_paid_purchase_contributions/i);
  assert.doesNotMatch(contributionGateMigration, /grant execute on function public\.homi_require_paid_purchase_contributions/i);

  assert.match(purchasesRoute, /homi_create_purchase_proposal/);
  assert.match(purchasesRoute, /p_package_count: packageCount/);
  assert.match(purchasesRoute, /homi_record_simulated_purchase_and_update_inventory/);
  assert.match(purchasesRoute, /requirePaidPurchaseContributions\(auth, householdId, \[proposalId\]\)[\s\S]*?homi_record_simulated_purchase_and_update_inventory/);
  assert.match(purchasesRoute, /inventoryUnitsAdded: Number\(order\.inventory_units_added \?\? 0\)/);
  assert.match(purchasePage, /getListInventoryQueryKey\(householdId\)/);
  assert.match(purchasePage, /getGetSummaryQueryKey\(householdId\)/);
  assert.match(purchasePage, /getListActivityQueryKey\(householdId\)/);
  assert.match(purchasePage, /!contributionReadiness\.ready/);
  assert.match(activityRoute, /result_snapshot\?\.source === "simulated_purchase" \? "purchased"/);
});

test("Purchasing Agent shares use the same contribution gate before simulated submission", () => {
  const agentRoute = readFileSync(
    new URL("artifacts/api-server/src/routes/purchasing-agent.ts", root),
    "utf8",
  );
  const agentPage = readFileSync(
    new URL("artifacts/homi/src/pages/purchasing-agent.tsx", root),
    "utf8",
  );
  assert.match(agentRoute, /purchase_contributions/);
  assert.match(agentRoute, /contributionsByPurchaseProposal/);
  assert.match(agentRoute, /testCheckoutReady: contributionsEnabled && isTestCheckoutConfigured\(\)/);
  assert.match(agentRoute, /await requirePaidPurchaseContributions\([\s\S]*?homi_agent_submit_mock_order/);
  assert.match(agentPage, /getContributionReadiness\(line\.totalCents, line\.allocations, line\.contributions\)/);
  assert.match(agentPage, /disabled=\{submitMutation\.isPending \|\| !allSharesPaid\}/);
  assert.match(agentPage, /startLineContribution\(line\.purchaseProposalId\)/);
});
