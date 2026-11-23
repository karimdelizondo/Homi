import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import app from "../src/app.ts";
import {
  cronSecretMatches,
  householdLocalDate,
  householdLocalHour,
} from "../src/lib/purchasing-agent-cron.ts";
import { runHouseholdBatches } from "../src/lib/purchasing-agent-cron-jobs.ts";

const originalCronSecret = process.env.CRON_SECRET;
let server: Server;
let baseUrl = "";

before(async () => {
  process.env.CRON_SECRET = "unit-test-cron-secret";
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test API server did not bind.");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;
});

test("cron secret comparison rejects missing, incorrect, and oversized values", () => {
  assert.equal(cronSecretMatches(undefined, "expected-secret"), false);
  assert.equal(cronSecretMatches("wrong-secret", "expected-secret"), false);
  assert.equal(cronSecretMatches("x".repeat(513), "expected-secret"), false);
  assert.equal(cronSecretMatches("expected-secret", "expected-secret"), true);
});

test("low-stock scheduler uses each household's local hour and date", () => {
  const eightInEdmonton = new Date("2026-03-08T14:00:00.000Z");
  assert.equal(householdLocalHour(eightInEdmonton, "America/Edmonton"), 8);
  assert.equal(householdLocalDate(eightInEdmonton, "America/Edmonton"), "2026-03-08");
});

test("internal cron endpoints reject missing and wrong secrets before database access", async () => {
  for (const headers of [{}, { "x-cron-secret": "wrong-secret" }]) {
    const response = await fetch(`${baseUrl}/api/internal/cron/low-stock-scan`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: "{}",
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized." });
  }
});

test("a failing household is isolated while the remaining batch continues", async () => {
  const failed: string[] = [];
  const result = await runHouseholdBatches(
    [{ id: "home-a" }, { id: "home-b" }, { id: "home-c" }],
    async (household) => {
      if (household.id === "home-b") throw new Error("query failed");
      return household.id === "home-a" ? 2 : 1;
    },
    (household) => failed.push(household.id),
  );
  assert.deepEqual(result, { householdsProcessed: 2, itemsCreated: 3, failures: 1 });
  assert.deepEqual(failed, ["home-b"]);
});

test("automation migration protects draft writes and retains purchase history", () => {
  const migration = readFileSync(
    new URL("../../../supabase/migrations/018_purchasing_agent_automation.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create unique index shelf_suggestions_one_open_per_item/i);
  assert.match(migration, /alter table public\.shelf_suggestions enable row level security/i);
  assert.match(migration, /grant select,insert,update on public\.shelf_suggestions to service_role/i);
  assert.match(migration, /cron_authorization_expired/);
  assert.match(migration, /cron_proposal_expired/);
  assert.match(migration, /requested_by=auth\.uid\(\)/);
  assert.match(migration, /jsonb_array_elements\(v_request\.items\)/);
  assert.match(migration, /'pending_admin_authorization'[\s\S]*?created_at<=p_now-interval '7 days'/);
  assert.match(migration, /created_at>=clock_timestamp\(\)-interval '7 days'/);
  assert.match(migration, /default 'America\/Edmonton'/);
  assert.doesNotMatch(migration, /create policy cron_runs_admin_read/i);
  assert.match(migration, /not has_table_privilege\('authenticated','public\.cron_runs','SELECT'\)/);
  assert.match(migration, /delete from public\.shelf_suggestions where household_id=p_household_id/i);
  assert.doesNotMatch(migration, /insert into public\.(?:homi_agent_proposals|homi_agent_orders|purchase_proposals|mock_orders)/i);
  assert.doesNotMatch(migration, /homi_reserve_ai_request/i);
  assert.doesNotMatch(migration, /set status\s*=\s*'approved'/i);
  const rollover = migration.slice(
    migration.indexOf("create function public.homi_cron_monthly_rollover_household"),
    migration.indexOf("-- Keep the existing guarded household deletion function"),
  );
  assert.doesNotMatch(rollover, /delete from public\.(?:homi_agent_orders|mock_orders|expense_allocations)/i);
  assert.doesNotMatch(rollover, /set status\s*=\s*'approved'/i);
});
