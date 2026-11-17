import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../../../supabase/migrations/011_reusable_household_invites.sql", import.meta.url),
  "utf8",
);
const shortCodeMigration = readFileSync(
  new URL("../../../supabase/migrations/012_short_invite_codes.sql", import.meta.url),
  "utf8",
);
const compactLinkMigration = readFileSync(
  new URL("../../../supabase/migrations/013_compact_invite_links.sql", import.meta.url),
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
const util = readFileSync(new URL("../../homi/src/lib/util.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../homi/src/App.tsx", import.meta.url), "utf8");
const apiSpec = readFileSync(
  new URL("../../../lib/api-spec/openapi.yaml", import.meta.url),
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
  assert.match(householdPage, /Share this short link with up to four roommates/);
  assert.match(householdPage, /works for 24 hours or until an admin revokes it/);
  assert.match(onboardingPage, /Each invite works for multiple roommates for 24 hours/);
});

test("short invite codes remain readable and accept existing long links", () => {
  const createBody = shortCodeMigration.match(
    /create or replace function public\.homi_create_invite\(p_household_id uuid\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/i,
  )?.[1];
  const joinBody = shortCodeMigration.match(
    /create or replace function public\.homi_join_household\(p_token text\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/i,
  )?.[1];
  assert.ok(createBody, "short-code creation RPC is replaced");
  assert.ok(joinBody, "short-code join RPC is replaced");
  assert.match(createBody, /substr\([\s\S]*?1,\s*24\s*\)/i);
  assert.match(joinBody, /\[a-f0-9\]\{24\}/i);
  assert.match(joinBody, /\[a-f0-9\]\{64\}/i, "existing long codes remain accepted");
  assert.match(joinBody, /regexp_replace[\s\S]*?\[\[:space:\]\]/i);
  assert.match(shortCodeMigration, /sha256[\s\S]*?v_token/i);
  assert.match(householdPage, /BASE_URL\}j\/\$\{encodeURIComponent\(invite\.token\)\}/);
  assert.match(householdPage, /formatInviteCode\(invite\.token\)/);
  assert.match(onboardingPage, /normalizeInviteCode\(token\)/);
  assert.match(onboardingPage, /isValidInviteCode\(token\)/);
  assert.match(util, /params\.get\('i'\)[\s\S]*?params\.get\('token'\)/);
  assert.match(app, /function OnboardingEntry\(\)[\s\S]*?captureJoinToken\(\)[\s\S]*?<RequireAuth needsHousehold=\{false\}>/);
  assert.match(app, /path="\/join" component=\{OnboardingEntry\}/);
  assert.match(apiSpec, /token: \{ type: string, minLength: 16, maxLength: 256 \}/);
});

test("compact invite links preserve code entropy and accept existing invitations", () => {
  const createBody = compactLinkMigration.match(
    /create or replace function public\.homi_create_invite\(p_household_id uuid\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/i,
  )?.[1];
  const joinBody = compactLinkMigration.match(
    /create or replace function public\.homi_join_household\(p_token text\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/i,
  )?.[1];
  assert.ok(createBody);
  assert.ok(joinBody);
  assert.match(createBody, /substr[\s\S]*?uuid_send[\s\S]*?1,\s*12[\s\S]*?base64/i);
  assert.match(createBody, /translate[\s\S]*?'\+\/'[\s\S]*?'\._'/i);
  assert.match(joinBody, /\[A-Za-z0-9\._\]\{16\}/);
  assert.match(joinBody, /\[a-fA-F0-9\]\{24\}/);
  assert.match(joinBody, /\[a-fA-F0-9\]\{64\}/);
  assert.match(householdPage, /BASE_URL\}j\/\$\{encodeURIComponent\(invite\.token\)\}/);
  assert.match(app, /path="\/j\/:inviteCode"/);
  assert.match(util, /pathToken = window\.location\.pathname\.match/);
  assert.match(util, /\[A-Za-z0-9\._\]\{16\}\|\[a-fA-F0-9\]\{24\}/);
  assert.match(apiSpec, /token: \{ type: string, minLength: 16, maxLength: 256 \}/);
  assert.match(compactLinkMigration, /revoke all on function public\.homi_join_household\(text\)/i);
  assert.match(compactLinkMigration, /grant execute on function public\.homi_join_household\(text\) to authenticated/i);
});

test("migration preserves existing rows and does not weaken RLS", () => {
  assert.match(migration, /row-level security is not enabled/i);
  assert.match(migration, /add column if not exists revoked_at timestamptz/i);
  assert.doesNotMatch(migration, /\b(delete|truncate|drop)\s+(from|table|public\.)/i);
  assert.doesNotMatch(migration, /disable row level security/i);
  assert.doesNotMatch(migration, /alter table public\.household_invites[^;]*disable row level security/i);
  assert.doesNotMatch(shortCodeMigration, /\b(delete|truncate|drop)\s+(from|table|public\.)/i);
  assert.doesNotMatch(shortCodeMigration, /disable row level security/i);
  assert.doesNotMatch(compactLinkMigration, /\b(delete|truncate|drop)\s+(from|table|public\.)/i);
  assert.doesNotMatch(compactLinkMigration, /disable row level security/i);
});
