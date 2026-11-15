import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

// This is the disposable M1 test household, not a user household.
const householdId = "4bcffe94-0efd-4fe4-af19-54b6a02b582a";
const base = `https://${process.env.REPLIT_DEV_DOMAIN}/api/households/${householdId}`;
const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const report = { startedAt: new Date().toISOString(), results: [], passed: false };
let token;
let itemId;

async function request(url, method = "GET", body, authenticated = true) {
  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      apikey: publishableKey,
      ...(authenticated && token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(35000),
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

function record(label) {
  report.results.push({ label, result: "PASS" });
}

try {
  assert.ok(supabaseUrl && publishableKey);
  const login = await request(`${supabaseUrl}/auth/v1/token?grant_type=password`, "POST", {
    email: process.env.HOMI_TEST_ADMIN_EMAIL,
    password: process.env.HOMI_TEST_ADMIN_PASSWORD,
  }, false);
  assert.equal(login.status, 200);
  token = login.data.access_token;
  record("Disposable household test administrator authenticated");

  const before = await request(`${supabaseUrl}/rest/v1/rpc/homi_get_ai_requests_remaining`, "POST", {
    p_household_id: householdId,
  });
  assert.equal(before.status, 200);
  const remainingBefore = Number(before.data);
  assert.ok(Number.isInteger(remainingBefore) && remainingBefore > 0 && remainingBefore <= 20);
  record("Shared daily quota is readable and within 0–20");

  const item = await request(`${base}/inventory`, "POST", {
    name: `M2 disposable low stock ${randomUUID().slice(0, 8)}`,
    category: "Other",
    quantity: 0,
    unit: "rolls",
    lowThreshold: 2,
    runningLow: true,
    idempotencyKey: randomUUID(),
  });
  assert.equal(item.status, 201);
  itemId = item.data.id;
  record("Disposable low-stock item created through authenticated API");

  const review = await request(`${base}/ai/inventory-review`, "POST", {});
  assert.equal(review.status, 200);
  assert.equal(review.data.model, "gemini-3.5-flash-lite");
  assert.ok(Array.isArray(review.data.recommendations));
  const recommendation = review.data.recommendations.find((entry) => entry.itemId === itemId);
  assert.ok(recommendation);
  assert.equal(recommendation.unit, "rolls");
  assert.equal(recommendation.currentQuantity, 0);
  assert.equal(recommendation.lowThreshold, 2);
  assert.equal(typeof recommendation.explanation, "string");
  assert.ok(recommendation.explanation.trim().length > 0);
  assert.ok(
    recommendation.recommendedAdd === null ||
      (typeof recommendation.recommendedAdd === "number" && recommendation.recommendedAdd >= 0),
  );
  assert.ok(
    recommendation.reorderWithinDays === null ||
      (Number.isInteger(recommendation.reorderWithinDays) && recommendation.reorderWithinDays >= 0),
  );
  assert.equal(review.data.remainingRequestsToday, remainingBefore - 1);
  record("Gemini returned structured guidance and consumed exactly one daily request");

  const inventoryAfter = await request(`${base}/inventory`);
  assert.equal(inventoryAfter.status, 200);
  assert.ok(inventoryAfter.data.some((entry) => entry.id === itemId));
  record("AI review left inventory unchanged");
  report.model = review.data.model;
  report.dailyRemainingBefore = remainingBefore;
  report.dailyRemainingAfter = review.data.remainingRequestsToday;
} catch (error) {
  report.error = error?.code === "ERR_ASSERTION" ? "Acceptance assertion failed" : "Request failed";
  process.exitCode = 1;
} finally {
  if (itemId && token) {
    const cleanup = await request(`${base}/inventory/${itemId}`, "DELETE");
    if (cleanup.status !== 204) {
      report.passed = false;
      report.cleanupError = true;
      process.exitCode = 1;
    } else {
      record("Disposable test inventory item deleted");
    }
  }
  if (token) {
    await request(`${supabaseUrl}/auth/v1/logout?scope=local`, "POST", undefined).catch(() => {});
  }
  report.passed = !report.error && !report.cleanupError &&
    report.results.every((result) => result.result === "PASS");
  writeFileSync(
    new URL("../../docs/M2_AI_TEST_RESULTS.json", import.meta.url),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  for (const result of report.results) console.log(`PASS ${result.label}`);
  if (!report.passed) console.log("M2 AI verification did not pass; see the redacted report.");
}
