import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import {
  checkoutSessionMatchesSavedContribution,
  findLatestCheckoutEventsForSessions,
  getActiveStripeDatabaseTarget,
  getStripeTestClient,
  processVerifiedStripeEvent,
  resolveStripeDatabaseTarget,
  verifyStripeWebhook,
} from "../src/lib/stripe-test";
import { publicConfig } from "../src/lib/supabase";

const oldStripeKey = process.env.HOMI_DEV_STRIPE_SECRET_KEY;
const oldWebhookSecret = process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET;
const oldNodeEnv = process.env.NODE_ENV;
const oldFeatureFlag = process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED;
const webhookSecret = "whsec_homi_test_secret";
const householdId = "00000000-0000-4000-8000-000000000001";
const proposalId = "00000000-0000-4000-8000-000000000002";
const contributionId = "00000000-0000-4000-8000-000000000003";
const userId = "00000000-0000-4000-8000-000000000004";

before(() => {
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "sk_test_homi_unit_test";
  process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET = webhookSecret;
  process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = "true";
  process.env.NODE_ENV = "development";
});

after(() => {
  if (oldStripeKey === undefined) delete process.env.HOMI_DEV_STRIPE_SECRET_KEY;
  else process.env.HOMI_DEV_STRIPE_SECRET_KEY = oldStripeKey;
  if (oldWebhookSecret === undefined) delete process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET;
  else process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET = oldWebhookSecret;
  if (oldNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = oldNodeEnv;
  if (oldFeatureFlag === undefined) delete process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED;
  else process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = oldFeatureFlag;
});

function makeEvent(
  type = "checkout.session.completed",
  options: {
    livemode?: boolean;
    amount?: number;
    paymentStatus?: string;
    sessionStatus?: string;
    metadataUser?: string;
    databaseTarget?: string;
  } = {},
) {
  return {
    id: "evt_homi_unit_test_1",
    object: "event",
    api_version: "2026-06-24",
    created: 1_800_000_000,
    livemode: options.livemode ?? false,
    pending_webhooks: 1,
    request: null,
    type,
    data: {
      object: {
        id: "cs_test_homiunit123",
        object: "checkout.session",
        client_reference_id: contributionId,
        amount_total: options.amount ?? 600,
        currency: "cad",
        mode: "payment",
        payment_status: options.paymentStatus ?? "paid",
        status: options.sessionStatus ?? "complete",
        livemode: options.livemode ?? false,
        metadata: {
          homi_contribution_id: contributionId,
          homi_proposal_id: proposalId,
          homi_household_id: householdId,
          homi_user_id: options.metadataUser ?? userId,
          homi_database_target: options.databaseTarget ?? "homi_development",
        },
      },
    },
  } as unknown as Stripe.Event;
}

function signedPayload(event: Stripe.Event) {
  const payload = JSON.stringify(event);
  const stripe = new Stripe("sk_test_homi_unit_test");
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: webhookSecret,
    timestamp: Math.floor(Date.now() / 1000),
  });
  return { payload, signature };
}

function mockServiceDb(
  result: { duplicate: boolean; status?: string } = { duplicate: false, status: "paid_test" },
  error: { code?: string; message?: string } | null = null,
) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data: result, error };
    },
  };
  return { db: db as never, calls };
}

test("only Stripe test keys can create a Checkout client", () => {
  process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = "true";
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "sk_test_homi_unit_test";
  assert.ok(getStripeTestClient());
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "sk_live_not_allowed";
  assert.throws(() => getStripeTestClient(), /not configured/i);
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "rk_test_restricted_test_key";
  assert.ok(getStripeTestClient());
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "rk_live_not_allowed";
  assert.throws(() => getStripeTestClient(), /not configured/i);
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "sk_test_homi_unit_test";
  process.env.NODE_ENV = "test";
  assert.throws(() => getStripeTestClient(), /not configured/i);
  process.env.NODE_ENV = "development";
  process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = "false";
  assert.throws(() => getStripeTestClient(), /not configured/i);
  process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = "true";
  process.env.HOMI_DEV_STRIPE_SECRET_KEY = "sk_test_homi_unit_test";
});

test("Checkout readiness requires test credentials in a non-production development host", async () => {
  const old = {
    stripe: process.env.HOMI_DEV_STRIPE_SECRET_KEY,
    webhook: process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET,
    url: process.env.HOMI_DEV_SUPABASE_URL,
    publishableKey: process.env.HOMI_DEV_SUPABASE_PUBLISHABLE_KEY,
    supabaseSecret: process.env.HOMI_DEV_SUPABASE_SECRET_KEY,
    sharedUrl: process.env.SUPABASE_URL,
    domain: process.env.REPLIT_DEV_DOMAIN,
    env: process.env.NODE_ENV,
    featureFlag: process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED,
    useDevelopmentBackend: process.env.HOMI_USE_DEVELOPMENT_BACKEND,
    originalServiceKey: process.env.HOMI_ORIGINAL_SUPABASE_SECRET_KEY,
    originalPublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
  };
  try {
    process.env.HOMI_DEV_STRIPE_SECRET_KEY = "sk_test_homi_unit_test";
    process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET = webhookSecret;
    process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = "true";
    process.env.HOMI_USE_DEVELOPMENT_BACKEND = "true";
    process.env.HOMI_DEV_SUPABASE_URL = "https://homi-development.supabase.co";
    process.env.HOMI_DEV_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_homi_dev_unit_test";
    process.env.HOMI_DEV_SUPABASE_SECRET_KEY = "sb_secret_homi_dev_unit_test";
    process.env.SUPABASE_URL = "https://original-homi.supabase.co";
    process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_homi_original_unit_test";
    process.env.HOMI_ORIGINAL_SUPABASE_SECRET_KEY = "sb_secret_homi_original_unit_test";
    process.env.REPLIT_DEV_DOMAIN = "homi-test.replit.dev";
    process.env.NODE_ENV = "development";
    const { isTestCheckoutConfigured } = await import("../src/lib/stripe-test");
    assert.equal(isTestCheckoutConfigured(), true);
    assert.equal(isTestCheckoutConfigured(), true);
    process.env.HOMI_DEV_SUPABASE_URL = "https://original-homi.supabase.co";
    assert.equal(isTestCheckoutConfigured(), false);
    process.env.HOMI_DEV_SUPABASE_URL = "https://homi-development.supabase.co";
    delete process.env.HOMI_USE_DEVELOPMENT_BACKEND;
    assert.equal(publicConfig().supabaseUrl, "https://original-homi.supabase.co");
    assert.equal(getActiveStripeDatabaseTarget(), "original_homi");
    assert.equal(isTestCheckoutConfigured(), true);
    process.env.HOMI_USE_DEVELOPMENT_BACKEND = "true";
    assert.equal(publicConfig().supabaseUrl, "https://homi-development.supabase.co");
    assert.equal(getActiveStripeDatabaseTarget(), "homi_development");
    delete process.env.HOMI_DEV_SUPABASE_URL;
    delete process.env.HOMI_DEV_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.HOMI_DEV_SUPABASE_SECRET_KEY;
    assert.equal(isTestCheckoutConfigured(), false);
    delete process.env.HOMI_USE_DEVELOPMENT_BACKEND;
    process.env.HOMI_ORIGINAL_SUPABASE_SECRET_KEY = "";
    assert.equal(isTestCheckoutConfigured(), false);
    process.env.NODE_ENV = "production";
    assert.equal(isTestCheckoutConfigured(), false);
  } finally {
    if (old.stripe === undefined) delete process.env.HOMI_DEV_STRIPE_SECRET_KEY;
    else process.env.HOMI_DEV_STRIPE_SECRET_KEY = old.stripe;
    if (old.webhook === undefined) delete process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET;
    else process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET = old.webhook;
    if (old.url === undefined) delete process.env.HOMI_DEV_SUPABASE_URL;
    else process.env.HOMI_DEV_SUPABASE_URL = old.url;
    if (old.publishableKey === undefined) delete process.env.HOMI_DEV_SUPABASE_PUBLISHABLE_KEY;
    else process.env.HOMI_DEV_SUPABASE_PUBLISHABLE_KEY = old.publishableKey;
    if (old.supabaseSecret === undefined) delete process.env.HOMI_DEV_SUPABASE_SECRET_KEY;
    else process.env.HOMI_DEV_SUPABASE_SECRET_KEY = old.supabaseSecret;
    if (old.sharedUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = old.sharedUrl;
    if (old.domain === undefined) delete process.env.REPLIT_DEV_DOMAIN;
    else process.env.REPLIT_DEV_DOMAIN = old.domain;
    if (old.env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = old.env;
    if (old.featureFlag === undefined) delete process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED;
    else process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED = old.featureFlag;
    if (old.useDevelopmentBackend === undefined) delete process.env.HOMI_USE_DEVELOPMENT_BACKEND;
    else process.env.HOMI_USE_DEVELOPMENT_BACKEND = old.useDevelopmentBackend;
    if (old.originalServiceKey === undefined) delete process.env.HOMI_ORIGINAL_SUPABASE_SECRET_KEY;
    else process.env.HOMI_ORIGINAL_SUPABASE_SECRET_KEY = old.originalServiceKey;
    if (old.originalPublishableKey === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = old.originalPublishableKey;
  }
});

test("valid Stripe signatures are accepted and invalid signatures are rejected", () => {
  const event = makeEvent();
  const { payload, signature } = signedPayload(event);
  assert.equal(verifyStripeWebhook(Buffer.from(payload), signature).id, event.id);
  assert.throws(
    () => verifyStripeWebhook(Buffer.from(payload), "t=1,v1=invalid"),
    /signature verification failed/i,
  );
});

test("verified success events forward the signed metadata and saved CAD amount for atomic server validation", async () => {
  const { db, calls } = mockServiceDb({ duplicate: false, status: "paid_test" });
  const result = await processVerifiedStripeEvent(makeEvent(), db);
  assert.deepEqual(result, { duplicate: false, status: "paid_test" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.name, "homi_process_stripe_contribution_event");
  assert.equal(calls[0]?.args.p_amount_total, 600);
  assert.equal(calls[0]?.args.p_currency, "cad");
  assert.equal(calls[0]?.args.p_mode, "payment");
  assert.equal(calls[0]?.args.p_contribution_id, contributionId);
  assert.equal(calls[0]?.args.p_user_id, userId);
});

test("webhook metadata routes to the selected database and older events default to Development", async () => {
  const event = makeEvent("checkout.session.completed", { databaseTarget: "original_homi" });
  const { db, calls } = mockServiceDb({ duplicate: false, status: "paid_test" });
  let target: string | null = null;
  await processVerifiedStripeEvent(event, undefined, (selected) => {
    target = selected;
    return db;
  });
  assert.equal(target, "original_homi");
  assert.equal(calls.length, 1);
  assert.equal(resolveStripeDatabaseTarget(undefined), "homi_development");
  assert.throws(
    () => resolveStripeDatabaseTarget("unexpected"),
    /invalid Homi database target/i,
  );
});

test("Stripe failure, expiry, and successful asynchronous events are routed for distinct outcomes", async () => {
  const cases = [
    ["checkout.session.completed", "paid", "complete"],
    ["checkout.session.async_payment_succeeded", "paid", "complete"],
    ["checkout.session.async_payment_failed", "unpaid", "complete"],
    ["checkout.session.expired", "unpaid", "expired"],
  ] as const;

  for (const [type, paymentStatus, sessionStatus] of cases) {
    const { db, calls } = mockServiceDb({ duplicate: false, status: "pending_test" });
    await processVerifiedStripeEvent(makeEvent(type, { paymentStatus, sessionStatus }), db);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.args.p_event_type, type);
  }
});

test("duplicate events return the stored state without creating a second update", async () => {
  const { db, calls } = mockServiceDb({ duplicate: true, status: "paid_test" });
  assert.deepEqual(await processVerifiedStripeEvent(makeEvent(), db), {
    duplicate: true,
    status: "paid_test",
  });
  assert.equal(calls.length, 1);
});

test("retrieved Checkout Sessions must match the buyer's saved contribution exactly", () => {
  const session = makeEvent("checkout.session.completed", {
    databaseTarget: "original_homi",
  }).data.object as Stripe.Checkout.Session;
  const saved = {
    contribution_id: contributionId,
    proposal_id: proposalId,
    household_id: householdId,
    user_id: userId,
    amount_cents: 600,
    currency_code: "CAD",
    contribution_status: "pending_test" as const,
    stripe_checkout_session_id: session.id,
  };
  assert.equal(checkoutSessionMatchesSavedContribution(session, saved, "original_homi"), true);
  assert.equal(
    checkoutSessionMatchesSavedContribution({ ...session, amount_total: 601 }, saved, "original_homi"),
    false,
  );
  assert.equal(
    checkoutSessionMatchesSavedContribution({ ...session, currency: "usd" }, saved, "original_homi"),
    false,
  );
  assert.equal(
    checkoutSessionMatchesSavedContribution({ ...session, livemode: true }, saved, "original_homi"),
    false,
  );
  assert.equal(checkoutSessionMatchesSavedContribution(session, saved, "homi_development"), false);
  assert.equal(
    checkoutSessionMatchesSavedContribution({
      ...session,
      metadata: { ...session.metadata, homi_user_id: "00000000-0000-4000-8000-000000000099" },
    }, saved, "original_homi"),
    false,
  );
});

test("Checkout event lookup paginates only until it finds the matching session", async () => {
  const matchingEvent = makeEvent();
  const unrelatedEvent = {
    ...makeEvent(),
    id: "evt_homi_unit_test_2",
    data: { object: { ...(makeEvent().data.object as object), id: "cs_test_other123" } },
  } as Stripe.Event;
  const pages = [
    { data: [unrelatedEvent], has_more: true },
    { data: [matchingEvent], has_more: true },
  ];
  let calls = 0;
  const stripe = {
    events: {
      list: async () => {
        calls += 1;
        return pages.shift() ?? { data: [], has_more: false };
      },
    },
  } as unknown as Stripe;
  const result = await findLatestCheckoutEventsForSessions(stripe, ["cs_test_homiunit123"]);
  assert.equal(result.get("cs_test_homiunit123")?.id, matchingEvent.id);
  assert.equal(calls, 2);
});

test("unrelated signed Stripe event types are acknowledged without requiring a database client", async () => {
  const result = await processVerifiedStripeEvent(makeEvent("customer.updated"));
  assert.deepEqual(result, { duplicate: false });
});

test("live-mode and mismatched signed events are rejected before a status write", async () => {
  const { db, calls } = mockServiceDb();
  await assert.rejects(
    () => processVerifiedStripeEvent(makeEvent("checkout.session.completed", { livemode: true }), db),
    /Live-mode Stripe events are not accepted/,
  );
  const rejectingDb = {
    rpc: async () => ({
      data: null,
      error: { code: "22023", message: "saved amount mismatch" },
    }),
  } as never;
  await assert.rejects(
    () => processVerifiedStripeEvent(makeEvent("checkout.session.completed", { amount: 601 }), rejectingDb),
    /does not match a saved contribution/,
  );
  assert.equal(calls.length, 0, "live-mode events are rejected before calling Supabase");
});

test("a database authorization rejection prevents a cross-member webhook update", async () => {
  const { db, calls } = mockServiceDb({ duplicate: false }, { code: "42501" });
  await assert.rejects(
    () => processVerifiedStripeEvent(makeEvent("checkout.session.completed", { metadataUser: userId }), db),
    /not authorized/i,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.args.p_user_id, userId);
});

test("migration isolates private session data and only permits secured test contribution writes", () => {
  const root = new URL("../../../", import.meta.url);
  const migration = readFileSync(new URL("supabase/migrations/014_m4_stripe_test_contributions.sql", root), "utf8");
  const confirmationMigration = readFileSync(new URL("supabase/migrations/015_m4_checkout_confirmation.sql", root), "utf8");
  const apiSpec = readFileSync(new URL("lib/api-spec/openapi.yaml", root), "utf8");
  const app = readFileSync(new URL("../src/app.ts", import.meta.url), "utf8");
  const purchases = readFileSync(new URL("../src/routes/purchases.ts", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../../homi/src/pages/purchases.tsx", import.meta.url), "utf8");
  const contributionRoute = purchases.slice(purchases.indexOf('"/households/:householdId/purchase-proposals/:proposalId/contribution-checkout"'));

  assert.match(migration, /alter table public\.purchase_contributions enable row level security/i);
  assert.match(migration, /alter table public\.purchase_contribution_sessions enable row level security/i);
  assert.match(migration, /revoke all on public\.purchase_contributions,[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant select \([\s\S]*?status, created_at, updated_at[\s\S]*?\) on public\.purchase_contributions to authenticated/i);
  assert.doesNotMatch(migration, /grant select on public\.purchase_contributions to authenticated/i);
  const clientReadGrant = migration.match(/grant select \([\s\S]*?\) on public\.purchase_contributions to authenticated/i)?.[0] ?? "";
  assert.doesNotMatch(clientReadGrant, /request_idempotency_key/i);
  assert.match(purchases, /select\(\s*"id,proposal_id,user_id,amount_cents,currency_code,status,created_at,updated_at"/);
  assert.match(purchases, /latestContributionKeys/);
  assert.match(apiSpec, /testCheckoutReady:\s*\n\s*type: boolean/);
  assert.match(contributionRoute, /homi_database_target:\s*getActiveStripeDatabaseTarget\(\)/);
  assert.match(migration, /grant execute on function public\.homi_process_stripe_contribution_event[\s\S]*?to service_role/i);
  assert.match(migration, /grant execute on function public\.homi_attach_purchase_contribution_checkout[\s\S]*?to service_role/i);
  assert.match(migration, /not has_function_privilege\([\s\S]*?homi_attach_purchase_contribution_checkout[\s\S]*?authenticated[\s\S]*?EXECUTE/i);
  assert.match(migration, /perform homi_private\.require_member\(p_household_id\)/i);
  assert.match(migration, /allocation\.user_id = auth\.uid\(\)/i);
  assert.match(migration, /contribution\.user_id = p_user_id/i);
  assert.match(migration, /unique index purchase_contributions_one_pending_per_member/i);
  assert.match(migration, /on conflict \(event_id\) do nothing/i);
  assert.match(migration, /v_row\.user_id <> p_user_id/i);
  assert.match(migration, /v_row\.amount_cents <> p_amount_total/i);
  assert.match(migration, /when p_event_type = 'checkout\.session\.async_payment_failed' then 'failed_test'/i);
  assert.match(migration, /when p_event_type = 'checkout\.session\.expired' then 'cancelled_test'/i);
  assert.match(migration, /then 'paid_test'/i);
  assert.match(migration, /create trigger purchase_proposals_cleanup_test_contributions/i);
  assert.match(confirmationMigration, /security definer[\s\S]*?set search_path = pg_catalog/i);
  assert.match(confirmationMigration, /contribution\.user_id = p_user_id/i);
  assert.match(confirmationMigration, /checkout\.stripe_checkout_session_id = p_session_id/i);
  assert.match(confirmationMigration, /revoke all on function public\.homi_list_user_test_checkout_sessions[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.match(confirmationMigration, /grant execute on function public\.homi_list_user_test_checkout_sessions[\s\S]*?to service_role/i);
  assert.doesNotMatch(confirmationMigration, /\b(insert into|update public\.|delete from|drop table|truncate)\b/i);
  assert.match(purchases, /homi_list_user_test_checkout_sessions/);
  assert.match(purchases, /await requireMember\(auth, params\.householdId\)/);
  assert.match(purchases, /checkoutSessionMatchesSavedContribution\(session, saved, target\)/);
  assert.match(purchases, /processVerifiedStripeEvent\(event, serviceDb\)/);
  assert.match(purchases, /stripe\.checkout\.sessions\.retrieve\(body\.sessionId\)/);
  assert.match(purchases, /\{CHECKOUT_SESSION_ID\}/);
  assert.match(purchases, /checkedCount: 0,\s*updatedCount: 0,\s*unavailableCount: 0/);
  assert.match(ui, /useConfirmPurchaseContribution/);
  assert.match(ui, /useReconcilePendingPurchaseContributions/);
  assert.doesNotMatch(migration, /\b(drop|truncate)\s+(table|public\.)/i);
  assert.doesNotMatch(migration, /delete from public\.(households|profiles|inventory_items|inventory_events)/i);
  assert.match(apiSpec, /PurchaseContributionInput:[\s\S]*?idempotencyKey/);
  assert.doesNotMatch(
    apiSpec.match(/PurchaseContributionInput:[\s\S]*?PurchaseContributionCheckout:/)?.[0] ?? "",
    /amountCents|userId|householdId/i,
  );
  assert.ok(app.indexOf('app.post(\n  "/api/stripe/webhook"') < app.indexOf("app.use(express.json"));
  assert.match(app, /express\.raw\(\{ type: "application\/json"/);
  assert.match(app, /verifyStripeWebhook\(req\.body, signature\)/);
  assert.match(contributionRoute, /homi_start_purchase_contribution/);
  assert.match(contributionRoute, /createServiceSupabaseClient\(\)\s*\.rpc\("homi_attach_purchase_contribution_checkout"/);
  assert.match(contributionRoute, /p_user_id: auth\.userId/);
  assert.match(contributionRoute, /unit_amount: Number\(attempt\.amount_cents\)/);
  assert.match(contributionRoute, /idempotencyKey: `homi-contribution-\$\{attempt\.id\}`/);
  assert.match(ui, /purchases\.data\?\.testCheckoutReady === true/);
  assert.doesNotMatch(contributionRoute, /body\.(amount|amountCents|userId|currency)/i);
  assert.doesNotMatch(contributionRoute, /transfers\.create|paymentIntents\.create|mock_orders|inventory_items/);
});
