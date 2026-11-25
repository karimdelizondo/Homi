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

test("create route authenticates an admin, reserves first, then sends only a stop-before-payment task", async () => {
  const rpcCalls: string[] = [];
  let fetchCalls = 0;
  let sentPayload: Record<string, any> | undefined;
  await withApi({
    rpc: async (name, args) => {
      rpcCalls.push(name);
      if (name === "homi_agent_crossmint_reserve") {
        assert.deepEqual(args, { p_household_id: householdId, p_proposal_id: proposalId });
        return { data: { refused: false, checkout: reservation() }, error: null };
      }
      if (name === "homi_agent_crossmint_validate_start") {
        assert.deepEqual(args, {
          p_household_id: householdId,
          p_proposal_id: proposalId,
          p_proposal_hash: proposalHash,
        });
        return {
          data: {
            authorized: true,
            admin_user_id: adminId,
            proposal_hash: proposalHash,
            expires_at: reservation().authorization_expires_at,
          },
          error: null,
        };
      }
      if (name === "homi_agent_crossmint_attach_run") {
        assert.deepEqual(args, {
          p_household_id: householdId,
          p_proposal_id: proposalId,
          p_run_id: runId,
          p_status: "queued",
          p_provider_revision: 1,
        });
        return {
          data: {
            duplicate: false,
            checkout: storedRecord({ run_id: runId, status: "queued", provider_revision: 1 }),
          },
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    fetcher: async (_url, init) => {
      fetchCalls += 1;
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-crossmint-user-id"), userId);
      sentPayload = JSON.parse(String(init?.body));
      return jsonResponse({ runId, status: "queued", revision: 1 }, 202);
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      checkoutId,
      proposalId,
      runId,
      status: "queued",
      createdAt: "2026-11-24T18:00:00.000Z",
      providerRevision: 1,
    });
  });
  assert.deepEqual(rpcCalls, [
    "homi_agent_crossmint_reserve",
    "homi_agent_crossmint_validate_start",
    "homi_agent_crossmint_attach_run",
  ]);
  assert.equal(fetchCalls, 1);
  assert.equal(sentPayload?.constraints.maxCost.amount, "12.50");
  assert.equal(sentPayload?.constraints.maxCost.currency, "CAD");
  assert.match(sentPayload?.request.task, /Do not .* payment details/i);
  assert.match(sentPayload?.request.task, /Stop at the payment step/i);
  assert.equal(JSON.stringify(sentPayload).toLowerCase().includes("cardnumber"), false);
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

test("unapproved or duplicate proposal reservation never reaches Crossmint", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async (name) => name === "homi_agent_crossmint_reserve"
      ? {
        data: { refused: true, reason: "A current administrator approval is required." },
        error: null,
      }
      : { data: null, error: null },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approved: true, adminUserId: userId }),
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /administrator approval/i);
  });
  assert.equal(fetchCalls, 0);
});

test("an existing reservation blocks a second create attempt without calling Crossmint", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async () => ({
      data: { refused: true, reason: "This proposal already has a Crossmint checkout reservation." },
      error: null,
    }),
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /already has a Crossmint checkout/i);
  });
  assert.equal(fetchCalls, 0);
});

test("an approval that expires or changes after reservation blocks the provider call", async () => {
  let fetchCalls = 0;
  let rpcCalls = 0;
  await withApi({
    rpc: async (name) => {
      rpcCalls += 1;
      if (name === "homi_agent_crossmint_reserve") {
        return { data: { refused: false, checkout: reservation() }, error: null };
      }
      if (name === "homi_agent_crossmint_validate_start") {
        return {
          data: { authorized: false, reason: "Proposal details changed after approval." },
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /changed after approval/i);
  });
  assert.equal(rpcCalls, 2);
  assert.equal(fetchCalls, 0);
});

test("missing migration keeps route disabled before any provider call", async () => {
  let fetchCalls = 0;
  await withApi({
    rpc: async () => ({ data: null, error: { code: "PGRST202", message: "function missing" } }),
    fetcher: async () => {
      fetchCalls += 1;
      return jsonResponse({});
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${proposalPath()}`, { method: "POST" });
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
    });
  });
  assert.match(capturedUrl, new RegExp(encodeURIComponent(runId)));
  assert.equal(crossmintUserId, userId);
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
    assert.equal((await response.json()).status, "cancel_requested");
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
