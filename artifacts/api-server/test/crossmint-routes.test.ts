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
    total_cents: 1250,
    retailer: "Walmart Canada",
    start_url: "https://www.walmart.ca/en/search?q=dish%20soap",
    authorization_expires_at: "2026-11-25T18:00:00.000Z",
    lines: [{
      name: "Dish soap",
      brand: "Sample",
      size: "650 mL",
      quantity: 1,
      unit_price_cents: 1000,
      total_cents: 1250,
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
    assert.equal(body.code, "CROSSMINT_CART_ONLY_UNSAFE");
    assert.match(body.error, /cannot guarantee cart-only behavior/i);
    assert.match(body.error, /No session was started/i);
  });
  assert.equal(rpcCalls, 0);
  assert.equal(fetchCalls, 0);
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
    assert.equal((await response.json()).code, "CROSSMINT_DISABLED");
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
