import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

const devShelf = read("supabase/manual/development/crossmint_shelf_compatibility.sql");
const devInstructions = read("supabase/manual/development/README.md");
const migration016 = read("supabase/migrations/016_m3_simulated_purchase_inventory.sql");
const migration017 = read("supabase/migrations/017_purchasing_agent.sql");
const migration019 = read("supabase/migrations/019_crossmint_agent_checkouts.sql");

test("Development sequence reuses the guarded migrations in dependency order", () => {
  const order = [
    "supabase/migrations/016_m3_simulated_purchase_inventory.sql",
    "supabase/migrations/017_purchasing_agent.sql",
    "supabase/manual/development/crossmint_shelf_compatibility.sql",
    "supabase/migrations/019_crossmint_agent_checkouts.sql",
  ];
  let previousIndex = -1;
  for (const file of order) {
    const index = devInstructions.indexOf(file);
    assert.ok(index > previousIndex, `${file} must appear after its prerequisite`);
    previousIndex = index;
  }
  assert.match(migration016, /public\.homi_record_simulated_purchase_and_update_inventory/i);
  assert.match(migration017, /create table public\.homi_agent_proposals/i);
  assert.match(migration017, /unique \(household_id,id\)/i);
  assert.match(migration019, /public\.homi_agent_crossmint_checkouts/i);
  assert.match(devInstructions, /Do \*\*not\*\* run[\s\S]*018_purchasing_agent_automation\.sql/i);
});

test("Development shelf dependency adds no automation or writable service role", () => {
  const sql = devShelf.replace(/--.*$/gm, "");
  assert.match(devShelf, /create table public\.shelf_suggestions/i);
  assert.match(devShelf, /enable row level security/i);
  assert.match(devShelf, /homi_private\.is_member\(household_id\)/i);
  assert.match(devShelf, /revoke all on public\.shelf_suggestions[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(devShelf, /grant select on public\.shelf_suggestions to authenticated/i);
  assert.doesNotMatch(sql, /cron_runs|homi_cron_|timezone|grant\s+.*\s+to\s+service_role/i);
  assert.match(sql, /foreign key \(household_id, shelf_item_id\)[\s\S]*references public\.inventory_items\(household_id, id\)/i);
});

test("Development compatibility migration fails closed on collisions and preserves RLS", () => {
  assert.match(devShelf, /shelf_suggestions already exists; review it instead of replacing it/i);
  assert.match(devShelf, /homi_agent_crossmint_checkouts[\s\S]*?migration 019 appears to be installed already/i);
  assert.match(devShelf, /inventory_items must have RLS enabled/i);
  assert.match(devShelf, /UNIQUE \(household_id, id\)/i);
  assert.match(devShelf, /begin;[\s\S]*?commit;/i);
});
