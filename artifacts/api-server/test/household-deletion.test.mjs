import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { invokeHouseholdDeletion } from "../src/lib/household-deletion.ts";

const migration = readFileSync(
  new URL("../../../supabase/migrations/009_safe_household_deletion.sql", import.meta.url),
  "utf8",
);
const functionBody = migration.match(/create or replace function public\.homi_delete_household[\s\S]*?\$function\$([\s\S]*?)\$function\$/i)?.[1];

class TestHttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const dependencies = {
  HttpError: TestHttpError,
  checkDb(error) {
    if (error?.code === "42501") throw new TestHttpError(403, "Forbidden");
    throw new TestHttpError(502, "Database failed");
  },
};

test("calls only the household deletion RPC with the requested household id", async () => {
  let call;
  await invokeHouseholdDeletion(async (name, args) => {
    call = { name, args };
    return { error: null };
  }, "household-a", dependencies);
  assert.deepEqual(call, {
    name: "homi_delete_household",
    args: { p_household_id: "household-a" },
  });
});

test("maps unauthorized calls to forbidden without reporting success", async () => {
  await assert.rejects(
    invokeHouseholdDeletion(async () => ({ error: { code: "42501", message: "denied" } }), "household-a", dependencies),
    (error) => error.status === 403,
  );
});

test("maps missing or inaccessible households to not found", async () => {
  await assert.rejects(
    invokeHouseholdDeletion(async () => ({ error: { code: "P0002", message: "not found" } }), "household-a", dependencies),
    (error) => error.status === 404,
  );
});

test("maps dependency and timeout failures to non-success responses", async () => {
  await assert.rejects(
    invokeHouseholdDeletion(async () => ({ error: { code: "23503", message: "foreign key" } }), "household-a", dependencies),
    (error) => error.status === 409 && error.message.includes("No data was deleted"),
  );
  await assert.rejects(
    invokeHouseholdDeletion(async () => ({ error: { code: "57014", message: "statement timeout" } }), "household-a", dependencies),
    (error) => error.status === 503 && error.message.includes("No data was deleted"),
  );
});

test("replacement migration authorizes owner/admin and scopes every household-owned delete", () => {
  assert.ok(functionBody, "function body is present");
  assert.match(migration, /security definer[\s\S]*set search_path = pg_catalog/i);
  assert.match(migration, /revoke all on function public\.homi_delete_household\(uuid\) from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.homi_delete_household\(uuid\) to authenticated/i);
  assert.doesNotMatch(migration, /alter table[\s\S]{0,120}row level security/i);
  assert.match(migration, /where not rel\.relrowsecurity/i);
  assert.match(functionBody, /auth\.uid\(\) is null/i);
  assert.match(functionBody, /household\.owner_id = auth\.uid\(\)/i);
  assert.match(functionBody, /member\.role = 'admin'/i);
  assert.match(functionBody, /for update of household/i);
  assert.match(functionBody, /with recursive household_tree/i);
  assert.match(functionBody, /where not rel\.relrowsecurity/i);
  assert.match(functionBody, /using errcode = '55000'/i);
  assert.match(functionBody, /is distinct from linked_purchase_data\.proposal_household_id/i);
  assert.match(functionBody, /public\.agent_runs[\s\S]*public\.restock_requests/i);

  const firstDelete = functionBody.indexOf("delete from public.notifications");
  assert.ok(functionBody.indexOf("with recursive household_tree") < firstDelete);
  assert.ok(functionBody.indexOf("purchase records are linked across households") < firstDelete);

  const deleteTargets = [...functionBody.matchAll(/delete from public\.([a-z_]+)\s+where\s+(?:household_id|id)\s*=\s*p_household_id/gi)]
    .map((match) => match[1]);
  assert.deepEqual(deleteTargets, [
    "notifications",
    "purchase_approvals",
    "expense_allocations",
    "mock_orders",
    "purchase_proposals",
    "household_invites",
    "inventory_events",
    "inventory_items",
    "household_members",
    "households",
  ]);
  assert.doesNotMatch(functionBody, /delete from public\.(profiles|homi_ai_daily_usage|homi_serpapi_monthly_usage|auth_users)\b/i);
  assert.doesNotMatch(functionBody, /\b(commit|rollback)\b/i);
});
