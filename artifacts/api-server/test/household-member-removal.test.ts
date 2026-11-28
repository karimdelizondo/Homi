import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { HttpError, checkDb } from "../src/lib/supabase";
import { invokeHouseholdMemberRemoval } from "../src/lib/household-member-removal";

const householdId = "00000000-0000-4000-8000-000000000001";
const otherHouseholdId = "00000000-0000-4000-8000-000000000002";
const memberUserId = "00000000-0000-4000-8000-000000000003";
const migration = readFileSync(
  new URL("../../../supabase/migrations/021_household_member_removal.sql", import.meta.url),
  "utf8",
);
const functionBody = migration.match(
  /create function public\.homi_remove_household_member[\s\S]*?\$function\$([\s\S]*?)\$function\$/i,
)?.[1];

test("requires household-admin authorization before invoking the scoped RPC", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let authorizedHousehold = "";
  await invokeHouseholdMemberRemoval(
    async (requestedHousehold) => { authorizedHousehold = requestedHousehold; },
    async (name, args) => {
      calls.push({ name, args });
      return { error: null };
    },
    householdId,
    memberUserId,
    checkDb,
  );
  assert.equal(authorizedHousehold, householdId);
  assert.deepEqual(calls, [{
    name: "homi_remove_household_member",
    args: { p_household_id: householdId, p_member_user_id: memberUserId },
  }]);
});

test("denied admin authorization never invokes the removal RPC", async () => {
  let rpcCalled = false;
  await assert.rejects(
    invokeHouseholdMemberRemoval(
      async () => { throw new HttpError(403, "Admin required."); },
      async () => {
        rpcCalled = true;
        return { error: null };
      },
      householdId,
      memberUserId,
      checkDb,
    ),
    (error: unknown) => error instanceof HttpError && error.status === 403,
  );
  assert.equal(rpcCalled, false);
});

test("cross-household authorization failure cannot invoke removal", async () => {
  let rpcCalled = false;
  await assert.rejects(
    invokeHouseholdMemberRemoval(
      async (requestedHousehold) => {
        assert.equal(requestedHousehold, otherHouseholdId);
        throw new HttpError(403, "Household access denied.");
      },
      async () => {
        rpcCalled = true;
        return { error: null };
      },
      otherHouseholdId,
      memberUserId,
      checkDb,
    ),
    (error: unknown) => error instanceof HttpError && error.status === 403,
  );
  assert.equal(rpcCalled, false);
});

test("database authorization and missing-household errors remain non-success responses", async () => {
  await assert.rejects(
    invokeHouseholdMemberRemoval(async () => undefined, async () => ({
      error: { code: "42501", message: "denied" },
    }), householdId, memberUserId, checkDb),
    (error: unknown) => error instanceof HttpError && error.status === 403,
  );
  await assert.rejects(
    invokeHouseholdMemberRemoval(async () => undefined, async () => ({
      error: { code: "P0002", message: "missing" },
    }), householdId, memberUserId, checkDb),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});

test("migration rejects self, owner, and non-member targets and no-ops on repeats", () => {
  assert.ok(functionBody, "function body is present");
  assert.match(functionBody, /homi_private\.require_member\(p_household_id,\s*true\)/i);
  assert.match(functionBody, /for update/i);
  assert.match(functionBody, /p_member_user_id\s*=\s*auth\.uid\(\)/i);
  assert.match(functionBody, /p_member_user_id\s*=\s*v_owner_id/i);
  assert.match(functionBody, /v_member_role\s*<>\s*'member'/i);
  assert.match(functionBody, /if not found then\s+return;\s+end if/i);
});

test("migration deletes only the exact household membership and preserves shared records", () => {
  assert.ok(functionBody, "function body is present");
  const targets = [...functionBody.matchAll(/delete from public\.([a-z_]+)/gi)]
    .map((match) => match[1]);
  assert.deepEqual(targets, ["household_members"]);
  assert.match(
    functionBody,
    /where household_id\s*=\s*p_household_id\s+and user_id\s*=\s*p_member_user_id\s+and role\s*=\s*'member'/i,
  );
  assert.doesNotMatch(functionBody, /delete from public\.(profiles|households|purchase_proposals|expense_allocations|inventory_items|inventory_events)/i);
});

test("migration exposes only the guarded authenticated function", () => {
  assert.match(migration, /security definer[\s\S]*set search_path = pg_catalog/i);
  assert.match(
    migration,
    /revoke all on function public\.homi_remove_household_member\(uuid, uuid\)\s+from public, anon, authenticated, service_role/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.homi_remove_household_member\(uuid, uuid\)\s+to authenticated/i,
  );
  assert.doesNotMatch(migration, /grant\s+delete\s+on\s+public\.household_members/i);
});
