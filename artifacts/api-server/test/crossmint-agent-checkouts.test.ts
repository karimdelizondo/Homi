import assert from "node:assert/strict";
import test from "node:test";
import {
  CrossmintAgentCheckoutError,
  CrossmintAgentCheckoutsAdapter,
  classifyCrossmintSafetyOutcome,
  getCrossmintConfigurationStatus,
  summarizeCrossmintAction,
  type CrossmintCreateCheckoutInput,
  type CrossmintRunAccessContext,
} from "../src/lib/crossmint-agent-checkouts";

const householdId = "00000000-0000-4000-8000-000000000001";
const proposalId = "00000000-0000-4000-8000-000000000002";
const userId = "00000000-0000-4000-8000-000000000003";
const adminUserId = "00000000-0000-4000-8000-000000000004";
const proposalHash = "a".repeat(64);
const runId = "run_test_123";

const createInput: CrossmintCreateCheckoutInput = {
  context: { householdId, proposalId, proposalHash, userId },
  startUrl: "https://www.walmart.ca/en/search?q=dish%20soap",
  task: "Add the approved dish soap item to the cart. Do not pay.",
  maxCost: { amount: "25.00", currency: "CAD" },
};

const runContext: CrossmintRunAccessContext = {
  ...createInput.context,
  runId,
};

function approved() {
  return {
    decision: "approved" as const,
    adminUserId,
    proposalHash,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function adapterWith(fetcher: typeof fetch, overrides: {
  verifyAdminApproval?: CrossmintAgentCheckoutAdapterOptions["verifyAdminApproval"];
  verifyRunAccess?: CrossmintAgentCheckoutAdapterOptions["verifyRunAccess"];
} = {}) {
  return new CrossmintAgentCheckoutsAdapter({
    getApiKey: () => "sk_production_unit_test_only",
    isEnabled: () => true,
    fetcher,
    verifyAdminApproval: overrides.verifyAdminApproval ?? (async () => approved()),
    verifyRunAccess: overrides.verifyRunAccess ?? (async () => {}),
  });
}

type CrossmintAgentCheckoutAdapterOptions = ConstructorParameters<
  typeof CrossmintAgentCheckoutsAdapter
>[0];

test("Crossmint readiness is disabled by default and reports key presence only", () => {
  assert.deepEqual(getCrossmintConfigurationStatus({}), {
    enabled: false,
    apiKeyAvailable: false,
    ready: false,
  });
  assert.deepEqual(getCrossmintConfigurationStatus({
    CROSSMINT_API_KEY: "configured-but-never-returned",
  }), {
    enabled: false,
    apiKeyAvailable: true,
    ready: false,
  });
  assert.deepEqual(getCrossmintConfigurationStatus({
    CROSSMINT_API_KEY: "configured-but-never-returned",
    CROSSMINT_AGENT_CHECKOUTS_ENABLED: "true",
  }), {
    enabled: true,
    apiKeyAvailable: true,
    ready: true,
  });
});

test("disabled adapter refuses before approval checks or network calls", async () => {
  let fetchCalls = 0;
  let approvalCalls = 0;
  const adapter = new CrossmintAgentCheckoutsAdapter({
    getApiKey: () => "sk_production_unit_test_only",
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({ runId, status: "queued" }, 202);
    },
    verifyAdminApproval: async () => {
      approvalCalls += 1;
      return approved();
    },
  });
  assert.equal(adapter.configurationStatus().ready, false);
  await assert.rejects(
    () => adapter.createCheckout(createInput),
    (error: unknown) => error instanceof CrossmintAgentCheckoutError
      && error.code === "CROSSMINT_DISABLED",
  );
  assert.equal(approvalCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("creation verifies admin approval before sending a server-side create request", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  let approvalCalls = 0;
  const adapter = adapterWith(async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return jsonResponse({ runId, status: "queued", revision: 1 }, 202);
  }, {
    verifyAdminApproval: async (input) => {
      approvalCalls += 1;
      assert.equal(input.context.proposalHash, proposalHash);
      return approved();
    },
  });

  const result = await adapter.createCheckout(createInput);
  assert.equal(approvalCalls, 1);
  assert.equal(result.runId, runId);
  assert.equal(result.status, "queued");
  assert.equal(capturedUrl, "https://www.crossmint.com/api/unstable/agent-checkouts");
  assert.equal(capturedInit?.method, "POST");
  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("x-api-key"), "sk_production_unit_test_only");
  assert.equal(headers.get("x-crossmint-user-id"), userId);
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    request: {
      startUrl: createInput.startUrl,
      task: createInput.task,
    },
    constraints: { maxCost: createInput.maxCost },
    browser: {
      location: { type: "country", countryCode: "CA" },
    },
  });
});

test("documented provider outcomes distinguish purchase, pending input, currency, and uncertainty", async () => {
  assert.equal(classifyCrossmintSafetyOutcome("succeeded"), "purchase_reported");
  assert.notEqual(classifyCrossmintSafetyOutcome("succeeded"), "in_progress");
  assert.equal(classifyCrossmintSafetyOutcome("starting", undefined, null), "reservation_unconfirmed");
  assert.equal(classifyCrossmintSafetyOutcome("queued"), "in_progress");
  assert.equal(classifyCrossmintSafetyOutcome("cancelled"), "cancelled");
  assert.equal(classifyCrossmintSafetyOutcome("blocked"), "blocked");
  assert.equal(classifyCrossmintSafetyOutcome("future_status"), "uncertain");
  assert.equal(classifyCrossmintSafetyOutcome("failed", {
    runId,
    status: "failed",
    reason: "reconciliation_required",
  }), "uncertain");
  assert.equal(classifyCrossmintSafetyOutcome("failed", {
    runId,
    status: "failed",
    reason: "browser_location_unsupported",
  }), "failed");
  assert.equal(classifyCrossmintSafetyOutcome("awaiting_input", {
    runId,
    status: "awaiting_input",
    requiredAction: { request: { interaction: { kind: "form" } } },
  }), "input_required");
  assert.equal(classifyCrossmintSafetyOutcome("awaiting_input", {
    runId,
    status: "awaiting_input",
    requiredAction: {
      request: { interaction: { kind: "payment", amount: { currency: "CAD" } } },
    },
  }), "payment_blocked");
  assert.equal(classifyCrossmintSafetyOutcome("awaiting_input", {
    runId,
    status: "awaiting_input",
    requiredAction: {
      request: { interaction: { kind: "payment", amount: { currency: "USD" } } },
    },
  }), "currency_mismatch");
  assert.equal(classifyCrossmintSafetyOutcome("awaiting_input", {
    runId,
    status: "awaiting_input",
    requiredAction: { request: { interaction: { kind: "payment", amount: {} } } },
  }), "currency_unverified");
});

test("only safe standard choices are exposed; payment, protected, and ambiguous requests fail closed", () => {
  const safeSnapshot = {
    runId,
    status: "awaiting_input",
    requiredAction: {
      requestId: "request_size",
      request: {
        question: "Choose a package size.",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        interaction: {
          kind: "form",
          fields: [{
            key: "size",
            label: "Package size",
            required: true,
            handling: "standard",
            input: { kind: "choice" },
            selection: {
              kind: "one",
              options: [
                { label: "Small", value: "small" },
                { label: "Large", value: "large" },
              ],
            },
          }],
        },
      },
    },
  };
  const safe = summarizeCrossmintAction(safeSnapshot, {
    startUrl: "https://www.walmart.ca/item",
    approvedTotalCents: 5000,
  });
  assert.equal(safe.question?.requestId, "request_size");
  assert.deepEqual(safe.question?.field.options.map((option) => option.value), ["small", "large"]);
  assert.equal(safe.blockedReason, null);

  const payment = summarizeCrossmintAction({
    runId,
    status: "awaiting_input",
    requiredAction: {
      requestId: "request_payment",
      request: {
        interaction: {
          kind: "payment",
          amount: { kind: "exact", value: "49.99", currency: "CAD" },
          merchant: { name: "Walmart Canada", url: "https://www.walmart.ca/checkout", countryCode: "CA" },
        },
      },
    },
  }, { startUrl: "https://www.walmart.ca/item", approvedTotalCents: 5000 });
  assert.equal(payment.payment?.safeToDisplay, true);
  assert.match(payment.blockedReason ?? "", /Payment authorization is not available/);
  assert.equal(payment.question, null);

  const overBudget = summarizeCrossmintAction({
    runId,
    status: "awaiting_input",
    requiredAction: {
      requestId: "request_payment",
      request: {
        interaction: {
          kind: "payment",
          amount: { kind: "exact", value: "50.01", currency: "CAD" },
          merchant: { url: "https://www.walmart.ca/checkout", countryCode: "CA" },
        },
      },
    },
  }, { startUrl: "https://www.walmart.ca/item", approvedTotalCents: 5000 });
  assert.equal(overBudget.payment?.safeToDisplay, false);
  assert.match(overBudget.payment?.blockedReason ?? "", /exceeds the approved/);

  const differentCurrency = summarizeCrossmintAction({
    runId,
    status: "awaiting_input",
    requiredAction: {
      requestId: "request_payment",
      request: {
        interaction: {
          kind: "payment",
          amount: { kind: "exact", value: "49.99", currency: "USD" },
          merchant: { url: "https://www.walmart.ca/checkout", countryCode: "CA" },
        },
      },
    },
  }, { startUrl: "https://www.walmart.ca/item", approvedTotalCents: 5000 });
  assert.equal(differentCurrency.payment?.safeToDisplay, false);
  assert.match(differentCurrency.payment?.blockedReason ?? "", /not CAD/);

  const protectedRequest = summarizeCrossmintAction({
    runId,
    status: "awaiting_input",
    requiredAction: {
      requestId: "request_password",
      request: {
        question: "Enter your password.",
        interaction: {
          kind: "form",
          fields: [{
            key: "password",
            label: "Password",
            handling: "protected",
            input: { kind: "text" },
          }],
        },
      },
    },
  }, { startUrl: "https://www.walmart.ca/item", approvedTotalCents: 5000 });
  assert.equal(protectedRequest.question, null);
  assert.match(protectedRequest.blockedReason ?? "", /ambiguous|private/i);

  const possiblyPrivateChoice = structuredClone(safeSnapshot);
  possiblyPrivateChoice.requiredAction.request.interaction.fields[0]!.selection.options[0] = {
    label: "Postal destination",
    value: "T2P 1A1",
  };
  const privateChoice = summarizeCrossmintAction(possiblyPrivateChoice, {
    startUrl: "https://www.walmart.ca/item",
    approvedTotalCents: 5000,
  });
  assert.equal(privateChoice.question, null);
  assert.match(privateChoice.blockedReason ?? "", /choices could not be safely verified/i);
});

test("creation fails closed when approval is absent, expired, or for a different proposal", async () => {
  let fetchCalls = 0;
  const makeAdapter = (approval: ReturnType<typeof approved>) => adapterWith(async () => {
    fetchCalls += 1;
    return jsonResponse({ runId, status: "queued" }, 202);
  }, { verifyAdminApproval: async () => approval });

  await assert.rejects(
    () => new CrossmintAgentCheckoutsAdapter({
      getApiKey: () => "sk_production_unit_test_only",
      isEnabled: () => true,
      fetcher: async () => {
        fetchCalls += 1;
        return jsonResponse({ runId, status: "queued" }, 202);
      },
    }).createCheckout(createInput),
    (error: unknown) => error instanceof CrossmintAgentCheckoutError
      && error.code === "CROSSMINT_APPROVAL_REQUIRED",
  );

  await assert.rejects(
    () => makeAdapter({ ...approved(), expiresAt: new Date(Date.now() - 1000).toISOString() })
      .createCheckout(createInput),
    (error: unknown) => error instanceof CrossmintAgentCheckoutError
      && error.code === "CROSSMINT_APPROVAL_REQUIRED",
  );

  await assert.rejects(
    () => makeAdapter({ ...approved(), proposalHash: "b".repeat(64) }).createCheckout(createInput),
    (error: unknown) => error instanceof CrossmintAgentCheckoutError
      && error.code === "CROSSMINT_APPROVAL_REQUIRED",
  );
  assert.equal(fetchCalls, 0);
});

test("create rejects unsafe URL, malformed limit, and invalid IDs before network access", async () => {
  let fetchCalls = 0;
  const adapter = adapterWith(async () => {
    fetchCalls += 1;
    return jsonResponse({ runId, status: "queued" }, 202);
  });
  await assert.rejects(() => adapter.createCheckout({
    ...createInput,
    startUrl: "http://retailer.example/item",
  }), { code: "CROSSMINT_INVALID_INPUT" });
  await assert.rejects(() => adapter.createCheckout({
    ...createInput,
    maxCost: { amount: "NaN", currency: "CAD" },
  }), { code: "CROSSMINT_INVALID_INPUT" });
  await assert.rejects(() => adapter.createCheckout({
    ...createInput,
    context: { ...createInput.context, userId: "not-a-user-id" },
  }), { code: "CROSSMINT_INVALID_INPUT" });
  assert.equal(fetchCalls, 0);
});

test("status retrieval checks household access and uses the documented GET endpoint", async () => {
  let capturedUrl = "";
  let capturedMethod = "";
  let accessOperation = "";
  const adapter = adapterWith(async (input, init) => {
    capturedUrl = String(input);
    capturedMethod = String(init?.method);
    return jsonResponse({
      runId,
      status: "awaiting_input",
      revision: 4,
      requiredAction: { requestId: "request_1" },
    });
  }, {
    verifyRunAccess: async (operation, context) => {
      accessOperation = operation;
      assert.equal(context.householdId, householdId);
      assert.equal(context.userId, userId);
    },
  });
  const snapshot = await adapter.getCheckout(runContext);
  assert.equal(accessOperation, "read");
  assert.equal(capturedMethod, "GET");
  assert.equal(
    capturedUrl,
    `https://www.crossmint.com/api/unstable/agent-checkouts/${encodeURIComponent(runId)}`,
  );
  assert.equal(snapshot.status, "awaiting_input");
  assert.equal(snapshot.revision, 4);
});

test("cancellation checks household access and uses the documented POST cancel endpoint", async () => {
  let capturedUrl = "";
  let capturedMethod = "";
  const adapter = adapterWith(async (input, init) => {
    capturedUrl = String(input);
    capturedMethod = String(init?.method);
    return jsonResponse({ runId, status: "accepted" }, 202);
  }, {
    verifyRunAccess: async (operation) => {
      assert.equal(operation, "cancel");
    },
  });
  assert.deepEqual(await adapter.cancelCheckout(runContext), {
    runId,
    status: "accepted",
  });
  assert.equal(capturedMethod, "POST");
  assert.equal(
    capturedUrl,
    `https://www.crossmint.com/api/unstable/agent-checkouts/${encodeURIComponent(runId)}/cancel`,
  );
});

test("safe response uses one stable message ID and never exposes protected input support", async () => {
  let capturedUrl = "";
  let capturedBody: Record<string, unknown> | undefined;
  const adapter = adapterWith(async (input, init) => {
    capturedUrl = String(input);
    capturedBody = JSON.parse(String(init?.body));
    return jsonResponse({ id: "message_ack" });
  }, {
    verifyRunAccess: async (operation) => assert.equal(operation, "respond"),
  });
  await adapter.respondToSafeQuestion(runContext, {
    requestId: "request_size",
    messageId: "00000000-0000-4000-8000-000000000006",
    fieldKey: "size",
    answer: "large",
  });
  assert.equal(capturedUrl, `https://www.crossmint.com/api/unstable/agent-checkouts/${encodeURIComponent(runId)}/messages`);
  assert.deepEqual(capturedBody, {
    id: "00000000-0000-4000-8000-000000000006",
    parts: [{
      type: "input_response",
      requestId: "request_size",
      action: "submit",
      response: { kind: "form", answers: { size: "large" } },
    }],
  });
});

test("safe response rejects payment-like, private, and unsupported fields before network access", async () => {
  let fetchCalls = 0;
  const adapter = adapterWith(async () => {
    fetchCalls += 1;
    return jsonResponse({});
  });
  await assert.rejects(() => adapter.respondToSafeQuestion(runContext, {
    requestId: "request_size",
    messageId: "00000000-0000-4000-8000-000000000006",
    fieldKey: "password",
    answer: "secret",
  }), { code: "CROSSMINT_INVALID_INPUT" });
  await assert.rejects(() => adapter.respondToSafeQuestion(runContext, {
    requestId: "request_size",
    messageId: "00000000-0000-4000-8000-000000000006",
    fieldKey: "size",
    answer: "buyer@example.com",
  }), { code: "CROSSMINT_INVALID_INPUT" });
  assert.equal(fetchCalls, 0);
});

test("safe answer timeout is surfaced as uncertain without revealing provider or answer data", async () => {
  const adapter = adapterWith(async () => {
    throw new Error("private-provider-error");
  });
  await assert.rejects(
    () => adapter.respondToSafeQuestion(runContext, {
      requestId: "request_size",
      messageId: "00000000-0000-4000-8000-000000000006",
      fieldKey: "size",
      answer: "large",
    }),
    (error: unknown) => {
      assert.ok(error instanceof CrossmintAgentCheckoutError);
      assert.equal(error.code, "CROSSMINT_UPSTREAM_ERROR");
      assert.equal(error.message.includes("private-provider-error"), false);
      assert.equal(error.message.includes("large"), false);
      return true;
    },
  );
});

test("status and cancellation fail closed without an access verifier", async () => {
  let fetchCalls = 0;
  const adapter = new CrossmintAgentCheckoutsAdapter({
    getApiKey: () => "sk_production_unit_test_only",
    isEnabled: () => true,
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({ runId, status: "queued" });
    },
  });
  await assert.rejects(
    () => adapter.getCheckout(runContext),
    { code: "CROSSMINT_ACCESS_DENIED" },
  );
  await assert.rejects(
    () => adapter.cancelCheckout(runContext),
    { code: "CROSSMINT_ACCESS_DENIED" },
  );
  assert.equal(fetchCalls, 0);
});

test("upstream errors are returned without leaking provider response bodies", async () => {
  const adapter = adapterWith(async () => new Response(
    JSON.stringify({ message: "do-not-expose-provider-detail" }),
    { status: 403 },
  ));
  await assert.rejects(
    () => adapter.createCheckout(createInput),
    (error: unknown) => {
      assert.ok(error instanceof CrossmintAgentCheckoutError);
      assert.equal(error.code, "CROSSMINT_UPSTREAM_ERROR");
      assert.equal(error.upstreamStatus, 403);
      assert.equal(error.message.includes("do-not-expose-provider-detail"), false);
      return true;
    },
  );
});
