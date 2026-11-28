import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const routeSource = await readFile(new URL("../src/routes/homi.ts", import.meta.url), "utf8");
const routeStart = routeSource.indexOf('router.get("/households/:householdId/consumption-events"');
assert.notEqual(routeStart, -1, "consumption events route should exist");
const route = routeSource.slice(routeStart, routeSource.indexOf("\n});", routeStart) + 4);

test("consumption history remains household-authorized and includes actual consumption only", () => {
  assert.match(route, /authenticate\(req\)/);
  assert.match(route, /requireMember\(auth,\s*householdId\)/);
  assert.match(route, /\.eq\("household_id",\s*householdId\)/);
  assert.match(route, /\.eq\("event_type",\s*"consumed"\)/);
  assert.match(route, /\.lt\("delta",\s*0\)/);
  assert.match(route, /\.not\("item_id",\s*"is",\s*null\)/);
});

test("consumption history uses a 90-day window and bounded, stable database pages", () => {
  assert.match(route, /90\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);
  assert.match(route, /\.gte\("created_at",\s*windowStart\.toISOString\(\)\)/);
  assert.match(route, /\.lte\("created_at",\s*windowEnd\.toISOString\(\)\)/);
  assert.match(route, /\.order\("created_at",\s*\{\s*ascending:\s*true\s*\}\)/);
  assert.match(route, /\.order\("id",\s*\{\s*ascending:\s*true\s*\}\)/);
  assert.match(route, /\.range\(offset,\s*offset\s*\+\s*pageSize\s*-\s*1\)/);
  assert.match(route, /itemId:\s*row\.item_id/);
});
