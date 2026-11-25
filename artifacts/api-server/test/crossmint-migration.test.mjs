import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../../../supabase/migrations/019_crossmint_agent_checkouts.sql", import.meta.url),
  "utf8",
);
const route = readFileSync(new URL("../src/routes/crossmint-checkouts.ts", import.meta.url), "utf8");
const routeIndex = readFileSync(new URL("../src/routes/index.ts", import.meta.url), "utf8");
const spec = readFileSync(new URL("../../../lib/api-spec/openapi.yaml", import.meta.url), "utf8");

function functionBody(name, signature) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `create function public\\.${escapedName}\\(\\s*${signature}\\s*\\)[\\s\\S]*?\\$function\\$([\\s\\S]*?)\\$function\\$`,
    "i",
  );
  return migration.match(pattern)?.[1];
}

test("migration is additive, guarded, and leaves Crossmint disabled until explicit server configuration", () => {
  assert.match(migration, /^-- Crossmint Agent Checkout reservations/m);
  assert.match(migration, /begin;[\s\S]*?commit;/i);
  assert.match(migration, /to_regclass\('public\.homi_agent_crossmint_checkouts'\) is not null/i);
  assert.match(migration, /alter table public\.homi_agent_crossmint_checkouts enable row level security/i);
  assert.match(migration, /revoke all on public\.homi_agent_crossmint_checkouts[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(migration, /grant\s+(insert|update|delete|all)\s+on\s+public\.homi_agent_crossmint_checkouts\s+to\s+authenticated/i);
  assert.match(migration, /unique \(household_id, proposal_id\)/i);
  assert.match(migration, /run_id text unique/i);
  assert.doesNotMatch(migration, /payment_details|card_number|cvc|stripe/i);
});

test("reservation RPC requires current member-admin, exact approval, and current spending limits", () => {
  const reserve = functionBody("homi_agent_crossmint_reserve", "p_household_id uuid,\\s*p_proposal_id uuid");
  assert.ok(reserve);
  assert.match(reserve, /homi_private\.require_member\(p_household_id, true\)/i);
  assert.match(reserve, /v_proposal\.status<>'authorized'/i);
  assert.match(reserve, /decision='approved'[\s\S]*?invalidated_at is null/i);
  assert.match(reserve, /used_at is not null/i);
  assert.match(reserve, /expires_at<=clock_timestamp\(\)/i);
  assert.match(reserve, /user_id=v_authorization\.admin_user_id[\s\S]*?role='admin'/i);
  assert.match(reserve, /homi_private\.homi_agent_proposal_hash\(p_proposal_id\)/i);
  assert.match(reserve, /v_hash is distinct from v_proposal\.proposal_hash/i);
  assert.match(reserve, /v_hash is distinct from v_authorization\.proposal_hash/i);
  assert.match(reserve, /v_proposal\.total_cents>v_limits\.per_order_cents/i);
  assert.match(reserve, /v_proposal\.total_cents>greatest\(0,v_limits\.monthly_limit_cents-v_monthly_spent\)/i);
  assert.match(reserve, /count\(distinct line\.retailer\)/i);
  assert.match(reserve, /insert into public\.homi_agent_crossmint_checkouts/i);
});

test("run lookup is household scoped and attach is creator/admin-only and one-time", () => {
  const get = functionBody("homi_agent_crossmint_get", "p_household_id uuid,\\s*p_proposal_id uuid");
  const validateStart = functionBody(
    "homi_agent_crossmint_validate_start",
    "p_household_id uuid,\\s*p_proposal_id uuid,\\s*p_proposal_hash text",
  );
  const attach = functionBody(
    "homi_agent_crossmint_attach_run",
    "p_household_id uuid,\\s*p_proposal_id uuid,\\s*p_run_id text,\\s*p_status text,\\s*p_provider_revision integer default null",
  );
  assert.ok(get);
  assert.ok(validateStart);
  assert.ok(attach);
  assert.match(get, /homi_private\.require_member\(p_household_id,false\)/i);
  assert.match(get, /proposal_matches/i);
  assert.match(get, /v_authorization\.expires_at>clock_timestamp\(\)/i);
  assert.match(get, /v_authorization\.admin_user_id[\s\S]*?role='admin'/i);
  assert.match(validateStart, /homi_private\.require_member\(p_household_id,true\)/i);
  assert.match(validateStart, /v_checkout\.status<>'starting'/i);
  assert.match(validateStart, /expires_at<=clock_timestamp\(\)/i);
  assert.match(validateStart, /homi_private\.homi_agent_proposal_hash\(p_proposal_id\)/i);
  assert.match(validateStart, /v_proposal\.total_cents>v_limits\.per_order_cents/i);
  assert.match(attach, /homi_private\.require_member\(p_household_id,true\)/i);
  assert.match(attach, /v_checkout\.initiated_by<>auth\.uid\(\)/i);
  assert.match(attach, /v_checkout\.run_id is not null/i);
  assert.match(attach, /v_checkout\.status<>'starting'/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_reserve\(uuid,uuid\)\s+to authenticated/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_validate_start\(uuid,uuid,text\)\s+to authenticated/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_get\(uuid,uuid\)\s+to authenticated/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_attach_run\(uuid,uuid,text,text,integer\)\s+to authenticated/i);
});

test("safe input retries bind one request to one message ID and answer hash", () => {
  const reserve = functionBody(
    "homi_agent_crossmint_reserve_input",
    "p_household_id uuid,\\s*p_proposal_id uuid,\\s*p_request_id text,\\s*p_message_id uuid,\\s*p_answer_hash text",
  );
  const finish = functionBody(
    "homi_agent_crossmint_finish_input",
    "p_household_id uuid,\\s*p_proposal_id uuid,\\s*p_request_id text,\\s*p_message_id uuid,\\s*p_answer_hash text",
  );
  assert.ok(reserve);
  assert.ok(finish);
  assert.match(migration, /input_hash text[\s\S]*?input_state text/i);
  assert.match(reserve, /homi_private\.require_member\(p_household_id,true\)/i);
  assert.match(reserve, /v_proposal\.status<>'authorized'/i);
  assert.match(reserve, /v_authorization\.expires_at<=clock_timestamp\(\)/i);
  assert.match(reserve, /v_authorization\.admin_user_id is distinct from v_checkout\.approved_by/i);
  assert.match(reserve, /user_id=auth\.uid\(\) and role='admin'/i);
  assert.match(reserve, /input_message_id is distinct from p_message_id/i);
  assert.match(reserve, /input_hash is distinct from p_answer_hash/i);
  assert.match(reserve, /interval '60 seconds'/i);
  assert.match(finish, /input_state='accepted'/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_reserve_input\(uuid,uuid,text,uuid,text\)\s+to authenticated/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_finish_input\(uuid,uuid,text,uuid,text\)\s+to authenticated/i);
  assert.doesNotMatch(migration, /input_answer\s+text/i);
});

test("readiness probe verifies the full migration contract without provider access", () => {
  const readiness = functionBody("homi_agent_crossmint_readiness", "p_household_id uuid");
  assert.ok(readiness);
  assert.match(readiness, /homi_private\.require_member\(p_household_id,false\)/i);
  assert.match(readiness, /homi_agent_crossmint_checkouts/);
  assert.match(readiness, /relrowsecurity/i);
  assert.match(readiness, /homi_agent_crossmint_reserve_input\(uuid,uuid,text,uuid,text\)/i);
  assert.match(readiness, /homi_agent_crossmint_finish_input\(uuid,uuid,text,uuid,text\)/i);
  assert.match(readiness, /has_function_privilege\('authenticated'/i);
  assert.match(readiness, /has_function_privilege\('anon'/i);
  assert.match(readiness, /prosecdef/i);
  assert.match(migration, /grant execute on function public\.homi_agent_crossmint_readiness\(uuid\)\s+to authenticated/i);
});

test("household deletion allowlist includes and deletes only the new checkout child rows", () => {
  const deletionBody = migration.match(
    /create or replace function public\.homi_delete_household[\s\S]*?\$function\$([\s\S]*?)\$function\$/i,
  )?.[1];
  assert.ok(deletionBody);
  assert.match(deletionBody, /public\.homi_agent_crossmint_checkouts/);
  assert.match(deletionBody, /delete from public\.homi_agent_crossmint_checkouts where household_id=p_household_id/i);
  assert.match(deletionBody, /public\.shelf_suggestions/);
  assert.match(deletionBody, /delete from public\.shelf_suggestions where household_id=p_household_id/i);
  assert.match(deletionBody, /where not rel\.relrowsecurity/i);
  assert.match(migration, /grant execute on function public\.homi_delete_household\(uuid\) to authenticated/i);
});

test("routes are authenticated, admin-gated for create/cancel, and do not use simulated submission RPCs", () => {
  assert.match(route, /authenticateRequest\(req\)/);
  assert.match(route, /requireHouseholdMember\(auth, params\.householdId, true\)/);
  assert.match(route, /homi_agent_crossmint_reserve/);
  assert.match(route, /homi_agent_crossmint_attach_run/);
  assert.match(route, /homi_agent_crossmint_get/);
  assert.match(route, /proposalMatches/);
  assert.match(route, /CROSSMINT_DISABLED/);
  assert.doesNotMatch(route, /homi_agent_submit_mock_order/);
  assert.doesNotMatch(route, /stripe/i);
  assert.match(routeIndex, /crossmintCheckoutsRouter/);
  assert.match(spec, /operationId: createAgentCrossmintCheckout/);
  assert.match(spec, /operationId: getAgentCrossmintCheckout/);
  assert.match(spec, /operationId: cancelAgentCrossmintCheckout/);
  assert.match(spec, /operationId: respondToAgentCrossmintQuestion/);
  assert.match(spec, /operationId: getAgentCrossmintReadiness/);
  assert.match(route, /homi_agent_crossmint_reserve_input/);
  assert.match(route, /homi_agent_crossmint_finish_input/);
  assert.match(route, /isCartOnlyExecutionVerified/);
});
