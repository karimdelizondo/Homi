import assert from "node:assert/strict";
import test from "node:test";
import express, { type ErrorRequestHandler } from "express";
import { createServer } from "node:http";
import {
  CrossmintAgentCheckoutsAdapter,
} from "../src/lib/crossmint-agent-checkouts";
import { createCrossmintCheckoutRouter } from "../src/routes/crossmint-checkouts";
import { HttpError, type AuthContext } from "../src/lib/supabase";

const householdId = "00000000-0000-4000-8000-000000000001";
const proposalId = "00000000-0000-4000-8000-000000000002";
const userId = "00000000-0000-4000-8000-000000000003";
const adminId = "00000000-0000-4000-8000-000000000004";
const checkoutId = "00000000-0000-4000-8000-000000000005";
const proposalHash = "a".repeat(64);
const runId = "crossmint_run_test";

type RpcHandler = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;

function reservation() {
  return {
    id: checkoutId,
    household_id: householdId,
    proposal_id: proposalId,
    proposal_hash: proposalHash,
    initiated_by: userId,
    approved_by: adminId,
    run_id: null,
    status: "starting",
    provider_revision: null,
    created_at: "2026-11-24T18:00:00.000Z",
    updated_at: "2026-11-24T18:00:00.000Z",
    total_cents: 1000,
    retailer: "Walmart Canada",
    start_url: "https://www.walmart.ca/en/search?q=dish%20soap",
    authorization_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    lines: [{
      name: "Dish soap",
      brand: "Sample",
      size: "650 mL",
      quantity: 1,
      unit_price_cents: 1000,
      total_cents: 1000,
      retailer: "Walmart Canada",
      product_url: "https://www.walmart.ca/en/search?q=dish%20soap",
    }],
  };
}

function storedRecord(overrides: Record<string, unknown> = {}) {
  const row = reservation();
  const { total_cents: _total, retailer: _retailer, start_url: _url, lines: _lines,
    authorization_expires_at: _expiry, ...record } = row;
  return { ...record, ...overrides };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function withApi(
  options: {
    rpc: RpcHandler;
    isEnabled?: boolean;
    isAdmin?: boolean;
    authenticated?: boolean;
    cartOnlyVerified?: boolean;
    pricesVerified?: boolean;
    fetcher: typeof fetch;
  },
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const fakeAuth = {
    userId,
    db: { rpc: options.rpc },
  } as unknown as AuthContext;
  const router = createCrossmintCheckoutRouter({
    authenticateRequest: async () => {
      if (options.authenticated === false) throw new HttpError(401, "Sign in required.");
      return fakeAuth;
    },
    requireHouseholdMember: async (_auth, _requestedHousehold, admin = false) => {
      if (options.isAdmin === false && admin) throw new HttpError(403, "Admin required.");
      if (_requestedHousehold !== householdId) throw new HttpError(403, "Wrong household.");
    },
    adapterFactory: (overrides = {}) => new CrossmintAgentCheckoutsAdapter({
      getApiKey: () => "sk_test_placeholder_for_mock_only",
      isEnabled: () => options.isEnabled ?? true,
      fetcher: options.fetcher,
      verifyAdminApproval: async (input) => {
        if (overrides.verifyAdminApproval) return overrides.verifyAdminApproval(input);
        throw new Error("No approval verifier configured.");
      },
      verifyRunAccess: async (operation, context) => {
        if (overrides.verifyRunAccess) return overrides.verifyRunAccess(operation, context);
        throw new Error("No run access verifier configured.");
      },
    }),
    isCartOnlyExecutionVerified: () => options.cartOnlyVerified ?? false,
    isProposalPriceCurrencyVerified: () => options.pricesVerified ?? false,
  });
  const app = express();
  app.use(express.json());
  app.use("/api", router);
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error instanceof HttpError ? error.status : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "Unexpected error." });
  };
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local test server did not bind.");
  try {
    await run(`http://127.0.0.1:${address.port}/api`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

function proposalPath() {
  return `/households/${householdId}/purchasing-agent/proposals/${proposalId}/crossmint-checkout`;
}

function readinessPath() {
  return `/households/${householdId}/purchasing-agent/crossmint-readiness`;
}

function messagePath() {
  return `${proposalPath()}/messages`;
}

const safeChoiceSnapshot = {
  runId,
  status: "awaiting_input",
  requiredAction: {
    requestId: "request_size",
    request: {
      question: "Choose a package size.",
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

test("readiness reports configuration and migration status without contacting Crossmint", async () => {
  let providerCalls = 0;
  await withApi({
    isEnabled: true,
    rpc: async (name) => {
      assert.equal(name, "homi_agent_crossmint_readiness");
      return { data: null, error: { code: "PGRST202", message: "function missing" } };
    },
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${readinessPath()}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.apiKeyAvailable, true);
    assert.equal(body.enabled, true);
    assert.equal(body.migration019Available, false);
    assert.equal(body.cartOnlyGateOpen, false);
    assert.equal(body.proposalPriceCurrencyVerified, false);
    assert.equal(body.liveModeAvailable, false);
    assert.ok(body.requiredServerScopes.includes("agent-checkouts.update"));
  });
  assert.equal(providerCalls, 0);
});

test("safe retailer response is admin-, proposal-, household-, and option-verified", async () => {
  const rpcCalls: string[] = [];
  const providerCalls: Array<{ url: string; method: string; body?: unknown }> = [];
  await withApi({
    cartOnlyVerified: true,
    rpc: async (name) => {
      rpcCalls.push(name);
      if (name === "homi_agent_crossmint_get") {
        return {
          data: {
            found: true,
            checkout: {
              ...storedRecord({ run_id: runId, proposal_matches: true }),
              total_cents: 1250,
              start_url: "https://www.walmart.ca/en/item",
            },
          },
          error: null,
        };
      }
      if (name === "homi_agent_crossmint_reserve_input") {
        return { data: { allowed: true, retry: false }, error: null };
      }
      if (name === "homi_agent_crossmint_finish_input") {
        return { data: { accepted: true }, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    fetcher: async (url, init) => {
      providerCalls.push({
        url: String(url),
        method: String(init?.method),
        ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      return String(url).endsWith("/messages")
        ? jsonResponse({ id: "ack" }, 200)
        : jsonResponse(safeChoiceSnapshot);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_size",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "size",
        answer: "large",
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.safeQuestion, null);
    assert.match(body.actionBlockedReason, /waiting for the retailer/);
  });
  assert.deepEqual(rpcCalls, [
    "homi_agent_crossmint_get",
    "homi_agent_crossmint_reserve_input",
    "homi_agent_crossmint_finish_input",
  ]);
  assert.equal(providerCalls.length, 2);
  assert.equal(providerCalls[0]?.method, "GET");
  assert.equal(providerCalls[1]?.method, "POST");
  assert.equal((providerCalls[1]?.body as any)?.parts?.[0]?.response?.answers?.size, "large");
});

test("payment prompts and stale proposals are never answered", async () => {
  let providerCalls = 0;
  let reserveCalls = 0;
  await withApi({
    cartOnlyVerified: true,
    rpc: async (name) => {
      if (name === "homi_agent_crossmint_get") {
        return {
          data: {
            found: true,
            checkout: {
              ...storedRecord({ run_id: runId, proposal_matches: true }),
              total_cents: 1250,
              start_url: "https://www.walmart.ca/en/item",
            },
          },
          error: null,
        };
      }
      reserveCalls += 1;
      return { data: { allowed: true }, error: null };
    },
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse({
        runId,
        status: "awaiting_input",
        requiredAction: {
          requestId: "request_payment",
          request: {
            interaction: {
              kind: "payment",
              amount: { kind: "exact", value: "12.50", currency: "CAD" },
              merchant: { url: "https://www.walmart.ca/checkout", countryCode: "CA" },
            },
          },
        },
      });
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_payment",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "payment",
        answer: "approve",
      }),
    });
    assert.equal(response.status, 409);
  });
  assert.equal(providerCalls, 1, "only a mocked status read is allowed");
  assert.equal(reserveCalls, 0);
});

test("closed cart-only gate blocks answer flow before database or provider access", async () => {
  let rpcCalls = 0;
  let providerCalls = 0;
  await withApi({
    rpc: async () => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_size",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "size",
        answer: "large",
      }),
    });
    assert.equal(response.status, 503);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(providerCalls, 0);
});

test("non-admin, cross-household, and stale-approval answer requests are denied before sending", async () => {
  let rpcCalls = 0;
  let providerCalls = 0;
  const common = {
    cartOnlyVerified: true,
    rpc: async () => {
      rpcCalls += 1;
      return {
        data: { found: true, checkout: storedRecord({ run_id: runId, proposal_matches: false }) },
        error: null,
      };
    },
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse(safeChoiceSnapshot);
    },
  };
  await withApi({ ...common, isAdmin: false }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_size",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "size",
        answer: "large",
      }),
    });
    assert.equal(response.status, 403);
  });
  assert.equal(rpcCalls, 0);

  await withApi(common, async (baseUrl) => {
    const otherHouseholdPath = messagePath().replace(householdId, "00000000-0000-4000-8000-000000000099");
    const response = await fetch(`${baseUrl}${otherHouseholdPath}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_size",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "size",
        answer: "large",
      }),
    });
    assert.equal(response.status, 403);
  });
  assert.equal(rpcCalls, 0, "cross-household access is rejected before the guarded RPC");

  await withApi(common, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_size",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "size",
        answer: "large",
      }),
    });
    assert.equal(response.status, 409);
  });
  assert.equal(providerCalls, 0, "stale approval is rejected before provider polling or submission");
});

test("duplicate in-flight safe answers do not reach Crossmint twice", async () => {
  let postCalls = 0;
  let providerReads = 0;
  await withApi({
    cartOnlyVerified: true,
    rpc: async (name) => {
      if (name === "homi_agent_crossmint_get") {
        return {
          data: {
            found: true,
            checkout: {
              ...storedRecord({ run_id: runId, proposal_matches: true }),
              total_cents: 1250,
              start_url: "https://www.walmart.ca/en/item",
            },
          },
          error: null,
        };
      }
      return { data: { allowed: false, inProgress: true }, error: null };
    },
    fetcher: async (_url, init) => {
      if (init?.method === "POST") postCalls += 1;
      else providerReads += 1;
      return jsonResponse(safeChoiceSnapshot);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: "request_size",
        messageId: "00000000-0000-4000-8000-000000000006",
        answerField: "size",
        answer: "large",
      }),
    });
    assert.equal(response.status, 409);
  });
  assert.equal(providerReads, 1);
  assert.equal(postCalls, 0);
});

test("uncertain answer retry reuses the identical Crossmint message ID and answer", async () => {
  let postAttempts = 0;
  const messageIds: string[] = [];
  const rpcCalls: string[] = [];
  const rpc: RpcHandler = async (name) => {
    rpcCalls.push(name);
    if (name === "homi_agent_crossmint_get") {
      return {
        data: {
          found: true,
          checkout: {
            ...storedRecord({ run_id: runId, proposal_matches: true }),
            total_cents: 1000,
            start_url: "https://www.walmart.ca/en/item",
          },
        },
        error: null,
      };
    }
    if (name === "homi_agent_crossmint_reserve_input") {
      return { data: { allowed: true, retry: rpcCalls.filter((call) => call === name).length > 1 }, error: null };
    }
    return { data: { accepted: true }, error: null };
  };
  const fetcher: typeof fetch = async (url, init) => {
    if (init?.method !== "POST") return jsonResponse(safeChoiceSnapshot);
    const body = JSON.parse(String(init.body));
    messageIds.push(body.id);
    postAttempts += 1;
    if (postAttempts === 1) throw new Error("simulated lost upstream response");
    return jsonResponse({ id: body.id });
  };
  await withApi({ cartOnlyVerified: true, rpc, fetcher }, async (baseUrl) => {
    const body = {
      requestId: "request_size",
      messageId: "00000000-0000-4000-8000-000000000006",
      answerField: "size",
      answer: "large",
    };
    const first = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(first.status, 502);
    const retry = await fetch(`${baseUrl}${messagePath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(retry.status, 200);
  });
  assert.equal(postAttempts, 2);
  assert.deepEqual(messageIds, [
    "00000000-0000-4000-8000-000000000006",
    "00000000-0000-4000-8000-000000000006",
  ]);
  assert.equal(rpcCalls.filter((call) => call === "homi_agent_crossmint_finish_input").length, 1);
});

test("even with the feature flag enabled, creation is blocked before database or provider calls", async () => {
  let rpcCalls = 0;
  let fetchCalls = 0;
  await withApi({
    rpc: async (name, args) => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.match(body.error, /cannot guarantee cart-only behavior/i);
    assert.match(body.error, /No session was started/i);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("approved checkout creation validates the exact line total and retailer domain before provider access", async () => {
  const makeRpc = (row: ReturnType<typeof reservation>): RpcHandler => async (name) => {
    if (name === "homi_agent_crossmint_reserve") {
      return { data: { refused: false, checkout: row }, error: null };
    }
    if (name === "homi_agent_crossmint_validate_start") {
      return {
        data: {
          authorized: true,
          admin_user_id: adminId,
          proposal_hash: proposalHash,
          expires_at: row.authorization_expires_at,
        },
        error: null,
      };
    }
    if (name === "homi_agent_crossmint_attach_run") {
      return { data: { checkout: { id: checkoutId, run_id: runId } }, error: null };
    }
    throw new Error(`Unexpected RPC: ${name}`);
  };

  let providerCalls = 0;
  await withApi({
    cartOnlyVerified: true,
    pricesVerified: true,
    rpc: makeRpc(reservation()),
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse({ runId, status: "queued", revision: 1 }, 202);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    const responseText = await response.text();
    assert.equal(response.status, 201, responseText);
    const body = JSON.parse(responseText);
    assert.equal(body.status, "queued");
  });
  assert.equal(providerCalls, 1, "provider access is mocked");

  const mismatchedMerchant = reservation();
  mismatchedMerchant.lines[0]!.product_url = "https://example.com/item";
  providerCalls = 0;
  await withApi({
    cartOnlyVerified: true,
    pricesVerified: true,
    rpc: makeRpc(mismatchedMerchant),
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse({ runId, status: "queued" }, 202);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /does not match the selected merchant/i);
  });
  assert.equal(providerCalls, 0);

  const inconsistentTotal = reservation();
  inconsistentTotal.total_cents = 1250;
  providerCalls = 0;
  await withApi({
    cartOnlyVerified: true,
    pricesVerified: true,
    rpc: makeRpc(inconsistentTotal),
    fetcher: async () => {
      providerCalls += 1;
      return jsonResponse({ runId, status: "queued" }, 202);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /does not match its exact line items/i);
  });
  assert.equal(providerCalls, 0);
});

test("disabled route performs no database reservation or provider request", async () => {
  let rpcCalls = 0;
  let fetchCalls = 0;
  await withApi({
    isEnabled: false,
    rpc: async () => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Crossmint checkout is disabled/i);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("verified cart-only gate alone cannot start checkout without verified price and currency provenance", async () => {
  let rpcCalls = 0;
  let fetchCalls = 0;
  await withApi({
    cartOnlyVerified: true,
    pricesVerified: false,
    rpc: async () => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /price and currency provenance/i);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("member without admin role cannot start a checkout", async () => {
  let rpcCalls = 0;
  let fetchCalls = 0;
  await withApi({
    isAdmin: false,
    rpc: async () => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 403);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("missing migration keeps status route disabled before any provider call", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async () => ({ data: null, error: { code: "PGRST202", message: "function missing" } }),
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /migration 019/i);
  });
  assert.equal(fetchCalls, 0);
});

test("status route requires household membership and refuses a changed proposal before polling", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async () => ({
      data: { found: true, checkout: storedRecord({
        run_id: runId,
        proposal_matches: false,
      }) },
      error: null,
    }),
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({ runId, status: "running" });
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /changed after approval/i);
  });
  assert.equal(fetchCalls, 0);
});

test("status route reads the stored run with the original Crossmint user ID", async () => {
  let capturedUrl = "";
  let crossmintUserId = "";
  await withApi({
    rpc: async () => ({
      data: { found: true, checkout: storedRecord({ run_id: runId, proposal_matches: true }) },
      error: null,
    }),
    fetcher: async (url, init) => {
      capturedUrl = String(url);
      crossmintUserId = new Headers(init?.headers).get("x-crossmint-user-id") ?? "";
      return jsonResponse({ runId, status: "awaiting_input", revision: 3 });
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      checkoutId,
      proposalId,
      runId,
      status: "awaiting_input",
      createdAt: "2026-11-24T18:00:00.000Z",
      providerRevision: 3,
      safetyOutcome: "input_required",
    });
  });
  assert.match(capturedUrl, new RegExp(encodeURIComponent(runId)));
  assert.equal(crossmintUserId, userId);
});

test("status route reports provider purchase success without updating Homi records", async () => {
  const rpcCalls: string[] = [];
  await withApi({
    rpc: async (name) => {
      rpcCalls.push(name);
      return {
        data: { found: true, checkout: storedRecord({ run_id: runId, proposal_matches: true }) },
        error: null,
      };
    },
    fetcher: async () => jsonResponse({
      runId,
      status: "succeeded",
      revision: 4,
      result: { purchase: { kind: "confirmed_without_receipt" } },
    }),
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, "succeeded");
    assert.equal(body.safetyOutcome, "purchase_reported");
  });
  assert.deepEqual(rpcCalls, ["homi_agent_crossmint_get"]);
});

test("status route detects non-CAD payment requests and uncertain reconciliation without answering", async () => {
  const snapshots = [
    {
      status: "awaiting_input",
      requiredAction: {
        request: { interaction: { kind: "payment", amount: { currency: "USD" } } },
      },
      expected: "currency_mismatch",
    },
    {
      status: "failed",
      reason: "reconciliation_required",
      expected: "uncertain",
    },
  ];
  for (const snapshot of snapshots) {
    let rpcCalls = 0;
    await withApi({
      rpc: async (name) => {
        rpcCalls += 1;
        return {
          data: { found: true, checkout: storedRecord({ run_id: runId, proposal_matches: true }) },
          error: null,
        };
      },
      fetcher: async () => jsonResponse({
        runId,
        status: snapshot.status,
        revision: 5,
        ...("requiredAction" in snapshot ? { requiredAction: snapshot.requiredAction } : {}),
        ...("reason" in snapshot ? { reason: snapshot.reason } : {}),
      }),
    }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}${proposalPath()}`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.safetyOutcome, snapshot.expected);
    });
    assert.equal(rpcCalls, 1, "status reconciliation must be read-only");
  }
});

test("only an administrator can cancel and cancellation is provider-mocked", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async () => ({
      data: { found: true, checkout: storedRecord({ run_id: runId, proposal_matches: false }) },
      error: null,
    }),
    fetcher: async (_url, init) => {
      fetchCalls += 1;
      assert.equal(init?.method, "POST");
      return jsonResponse({ runId, status: "accepted" }, 202);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "DELETE" });
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.equal(body.status, "cancel_requested");
    assert.equal(body.safetyOutcome, "cancel_requested");
  });
  assert.equal(fetchCalls, 1);
});

test("a household member cannot cancel another administrator's run", async () => {
  let rpcCalls = 0;
  let fetchCalls = 0;
  await withApi({
    isAdmin: false,
    rpc: async () => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "DELETE" });
    assert.equal(response.status, 403);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("unauthenticated requests cannot create or poll a checkout", async () => {
  let rpcCalls = 0;
  let fetchCalls = 0;
  await withApi({
    authenticated: false,
    rpc: async () => {
      rpcCalls += 1;
      return { data: null, error: null };
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const createResponse = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    const statusResponse = await fetch(`${baseUrl}${proposalPath()}`);
    assert.equal(createResponse.status, 401);
    assert.equal(statusResponse.status, 401);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
});

test("missing or unauthorized run access does not call Crossmint", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async () => ({
      data: { found: true, checkout: storedRecord({ run_id: null }) },
      error: null,
    }),
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "DELETE" });
    assert.equal(response.status, 409);
  });
  assert.equal(fetchCalls, 0);
});
