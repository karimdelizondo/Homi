import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../../../supabase/migrations/011_reusable_household_invites.sql", import.meta.url),
  "utf8",
);
const routes = readFileSync(new URL("../src/routes/homi.ts", import.meta.url), "utf8");
const supabase = readFileSync(new URL("../src/lib/supabase.ts", import.meta.url), "utf8");
const householdPage = readFileSync(
  new URL("../../homi/src/pages/household.tsx", import.meta.url),
  "utf8",
);
const onboardingPage = readFileSync(
  new URL("../../homi/src/pages/onboarding.tsx", import.meta.url),
  "utf8",
);

function bodyFor(functionName, signature) {
  const escapedName = functionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `create or replace function public\\.${escapedName}\\(${signature}\\)[\\s\\S]*?\\$function\\$([\\s\\S]*?)\\$function\\$`,
    "i",
  );
  return migration.match(pattern)?.[1];
}

test("invitation redemption is reusable, expires, and rejects revoked or replayed memberships", () => {
  const joinBody = bodyFor("homi_join_household", "p_token text");
  assert.ok(joinBody, "join RPC is replaced");
  assert.match(migration, /add column if not exists revoked_at timestamptz/i);
  assert.match(joinBody, /v_invite\.revoked_at is not null/i);
  assert.match(joinBody, /v_invite\.expires_at <= clock_timestamp\(\)/i);
  assert.match(joinBody, /v_invite\.used_at is not null/i, "previously consumed legacy links stay invalid");
  assert.match(joinBody, /You already belong to this household\./);
  assert.doesNotMatch(joinBody, /update public\.household_invites/i, "a new redemption must not consume the invitation");
  assert.ok(
    joinBody.indexOf("from public.households") < joinBody.indexOf("for update")
      && joinBody.indexOf("from public.household_invites") < joinBody.lastIndexOf("for update"),
    "the function locks the household before locking the invitation",
  );
});

test("invitation creation and redemption both enforce the five-member limit under the household lock", () => {
  const createBody = bodyFor("homi_create_invite", "p_household_id uuid");
  const joinBody = bodyFor("homi_join_household", "p_token text");
  assert.ok(createBody, "create RPC is replaced");
  assert.ok(joinBody, "join RPC is replaced");
  assert.match(createBody, /homi_private\.require_member\(p_household_id, true\)/i);
  assert.match(createBody, /from public\.households[\s\S]*?for update/i);
  assert.match(joinBody, /from public\.households[\s\S]*?for update/i);
  assert.match(createBody, /count\(\*\)[\s\S]*?household_members[\s\S]*?>= 5/i);
  assert.match(joinBody, /count\(\*\)[\s\S]*?household_members[\s\S]*?>= 5/i);
  assert.match(migration, /This household has reached its maximum of 5 members\./);
  assert.match(supabase, /This household has reached its maximum of 5 members\./);
});

test("active invitations can only be revoked by a household admin", () => {
  const revokeBody = bodyFor("homi_revoke_invites", "p_household_id uuid");
  assert.ok(revokeBody, "revoke RPC is created");
  assert.match(revokeBody, /homi_private\.require_member\(p_household_id, true\)/i);
  assert.match(revokeBody, /from public\.households[\s\S]*?for update/i);
  assert.match(revokeBody, /update public\.household_invites[\s\S]*?set revoked_at = clock_timestamp\(\)/i);
  assert.match(migration, /grant execute on function public\.homi_revoke_invites\(uuid\) to authenticated/i);
  assert.match(migration, /revoke all on function public\.homi_revoke_invites\(uuid\) from public, anon, authenticated, service_role/i);
  assert.match(routes, /router\.delete\(\"\/households\/:householdId\/invites\"/);
  assert.match(routes, /requireMember\(auth, householdId, true\)/);
  assert.match(routes, /rpc\(\"homi_revoke_invites\"/);
  assert.match(householdPage, /Revoke active links/);
});

test("invite help text describes reusable links and the 24-hour expiry", () => {
  assert.match(householdPage, /Each person can use it until it expires in 24 hours or an admin revokes it/);
  assert.match(onboardingPage, /same invitation can be used by multiple roommates/);
});

test("migration preserves existing rows and does not weaken RLS", () => {
  assert.match(migration, /row-level security is not enabled/i);
  assert.match(migration, /add column if not exists revoked_at timestamptz/i);
  assert.doesNotMatch(migration, /\b(delete|truncate|drop)\s+(from|table|public\.)/i);
  assert.doesNotMatch(migration, /disable row level security/i);
  assert.doesNotMatch(migration, /alter table public\.household_invites[^;]*disable row level security/i);
});
