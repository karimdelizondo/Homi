import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { customFetch, setAuthRecoveryHandlers, setAuthTokenGetter } from "../../../lib/api-client-react/src/custom-fetch";
import { getOrCreateAuthClient } from "../src/lib/auth-client";
import { createExpiredSessionHandler } from "../src/lib/auth-recovery";

const originalFetch = globalThis.fetch;

function jsonResponse(status: number, value: unknown) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  setAuthTokenGetter(null);
  setAuthRecoveryHandlers(null);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setAuthTokenGetter(null);
  setAuthRecoveryHandlers(null);
});

test("invalid access token and failed refresh clear the local session without retry loops", async () => {
  let refreshCalls = 0;
  let expireCalls = 0;
  let token: string | null = "invalid-token";
  setAuthTokenGetter(() => token);
  setAuthRecoveryHandlers({
    refreshSession: async () => {
      refreshCalls += 1;
      return false;
    },
    onUnauthorized: async (rejected) => {
      assert.equal(rejected, "invalid-token");
      expireCalls += 1;
    },
  });
  let requestCalls = 0;
  globalThis.fetch = async () => {
    requestCalls += 1;
    return jsonResponse(401, { message: "Your session expired. Please sign in again." });
  };

  await assert.rejects(customFetch("/api/households"), (error: { status?: number }) => error.status === 401);
  assert.equal(requestCalls, 1, "a failed refresh must not retry with the invalid token");
  assert.equal(refreshCalls, 1);
  assert.equal(expireCalls, 1);
});

test("a successful refresh retries once with the new token and preserves valid access", async () => {
  let token = "old-token";
  let refreshCalls = 0;
  let expireCalls = 0;
  let requestCalls = 0;
  setAuthTokenGetter(() => token);
  setAuthRecoveryHandlers({
    refreshSession: async (rejected) => {
      assert.equal(rejected, "old-token");
      refreshCalls += 1;
      token = "new-token";
      return true;
    },
    onUnauthorized: () => { expireCalls += 1; },
  });
  globalThis.fetch = async (_input, init) => {
    requestCalls += 1;
    const authorization = new Headers(init?.headers).get("authorization");
    if (authorization === "Bearer old-token") return jsonResponse(401, { message: "expired" });
    assert.equal(authorization, "Bearer new-token");
    return jsonResponse(200, { households: ["existing-household"] });
  };

  const result = await customFetch<{ households: string[] }>("/api/households");
  assert.deepEqual(result.households, ["existing-household"]);
  assert.equal(requestCalls, 2);
  assert.equal(refreshCalls, 1);
  assert.equal(expireCalls, 0);
});

test("a valid session succeeds without refresh or sign-out", async () => {
  let refreshCalls = 0;
  let expireCalls = 0;
  setAuthTokenGetter(() => "valid-token");
  setAuthRecoveryHandlers({
    refreshSession: async () => { refreshCalls += 1; return false; },
    onUnauthorized: () => { expireCalls += 1; },
  });
  globalThis.fetch = async () => jsonResponse(200, { ok: true });

  assert.deepEqual(await customFetch("/api/households"), { ok: true });
  assert.equal(refreshCalls, 0);
  assert.equal(expireCalls, 0);
});

test("a retried 401 signs out instead of looping", async () => {
  let requestCalls = 0;
  let expireCalls = 0;
  setAuthTokenGetter(() => "still-rejected");
  setAuthRecoveryHandlers({
    refreshSession: async () => true,
    onUnauthorized: () => { expireCalls += 1; },
  });
  globalThis.fetch = async () => {
    requestCalls += 1;
    return jsonResponse(401, { message: "still unauthorized" });
  };

  await assert.rejects(customFetch("/api/households"), (error: { status?: number }) => error.status === 401);
  assert.equal(requestCalls, 2);
  assert.equal(expireCalls, 1);
});

test("concurrent 401s share a single refresh", async () => {
  let token = "old-token";
  let refreshCalls = 0;
  let requestCalls = 0;
  let resolveRefresh!: (value: boolean) => void;
  const refreshGate = new Promise<boolean>((resolve) => { resolveRefresh = resolve; });
  setAuthTokenGetter(() => token);
  setAuthRecoveryHandlers({
    refreshSession: async () => {
      refreshCalls += 1;
      const refreshed = await refreshGate;
      if (refreshed) token = "new-token";
      return refreshed;
    },
    onUnauthorized: () => { throw new Error("successful refresh should not expire"); },
  });
  globalThis.fetch = async (_input, init) => {
    requestCalls += 1;
    const authorization = new Headers(init?.headers).get("authorization");
    return authorization === "Bearer old-token"
      ? jsonResponse(401, { message: "expired" })
      : jsonResponse(200, { ok: true });
  };

  const first = customFetch<{ ok: boolean }>("/api/households");
  const second = customFetch<{ ok: boolean }>("/api/households");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(refreshCalls, 1);
  resolveRefresh(true);
  const results = await Promise.all([first, second]);
  assert.deepEqual(results, [{ ok: true }, { ok: true }]);
  assert.equal(requestCalls, 4);
  assert.equal(refreshCalls, 1);
});

test("concurrent terminal 401s share one failed refresh and one local sign-out", async () => {
  let refreshCalls = 0;
  let expireCalls = 0;
  let requestCalls = 0;
  let resolveRefresh!: (value: boolean) => void;
  const refreshGate = new Promise<boolean>((resolve) => { resolveRefresh = resolve; });
  setAuthTokenGetter(() => ({ accessToken: "expired", userId: "user-1" }));
  setAuthRecoveryHandlers({
    refreshSession: async () => {
      refreshCalls += 1;
      return refreshGate;
    },
    onUnauthorized: async () => { expireCalls += 1; },
  });
  globalThis.fetch = async () => {
    requestCalls += 1;
    return jsonResponse(401, { message: "expired" });
  };

  const first = customFetch("/api/households");
  const second = customFetch("/api/households");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(refreshCalls, 1);
  resolveRefresh(false);
  await Promise.all([
    assert.rejects(first, (error: { status?: number }) => error.status === 401),
    assert.rejects(second, (error: { status?: number }) => error.status === 401),
  ]);
  assert.equal(requestCalls, 2);
  assert.equal(refreshCalls, 1);
  assert.equal(expireCalls, 1);
});

test("403 is not treated as an expired session", async () => {
  let refreshCalls = 0;
  let expireCalls = 0;
  setAuthTokenGetter(() => "valid-token");
  setAuthRecoveryHandlers({
    refreshSession: async () => { refreshCalls += 1; return true; },
    onUnauthorized: () => { expireCalls += 1; },
  });
  globalThis.fetch = async () => jsonResponse(403, { message: "not allowed" });

  await assert.rejects(customFetch("/api/households"), (error: { status?: number }) => error.status === 403);
  assert.equal(refreshCalls, 0);
  assert.equal(expireCalls, 0);
});

test("terminal session recovery clears account state and redirects dashboard to login", async () => {
  let currentToken: string | null = "rejected-token";
  let location = "/dashboard";
  let clears = 0;
  let householdSelectionPreserved = 0;
  let signOutCalls = 0;
  let sessionCleared = 0;
  let redirects = 0;
  const handle = createExpiredSessionHandler({
    getCurrentIdentity: async () => currentToken ? { accessToken: currentToken, userId: "user-1" } : null,
    signOutLocal: async (rejectedToken) => {
      if (currentToken && currentToken !== rejectedToken) return false;
      signOutCalls += 1;
      currentToken = null;
      return true;
    },
    clearPrivateData: () => { clears += 1; },
    preserveHouseholdSelection: (userId) => {
      assert.equal(userId, 'user-1');
      householdSelectionPreserved += 1;
    },
    setSessionNull: () => { sessionCleared += 1; },
    isAtLoginPage: () => location === "/",
    redirectToLogin: () => { redirects += 1; location = "/"; },
  });

  await handle("rejected-token");
  assert.equal(signOutCalls, 1);
  assert.equal(clears, 1);
  assert.equal(householdSelectionPreserved, 1);
  assert.equal(sessionCleared, 1);
  assert.equal(redirects, 1);
  assert.equal(location, "/");
});

test("a remote sign-out error still clears local UI state and leaves the error page", async () => {
  let sessionCleared = 0;
  let redirects = 0;
  const handle = createExpiredSessionHandler({
    getCurrentIdentity: async () => ({ accessToken: "rejected-token", userId: "user-1" }),
    signOutLocal: async () => { throw new Error("remote revocation unavailable"); },
    clearPrivateData: () => undefined,
    preserveHouseholdSelection: () => undefined,
    setSessionNull: () => { sessionCleared += 1; },
    isAtLoginPage: () => false,
    redirectToLogin: () => { redirects += 1; },
  });

  await handle("rejected-token", "user-1");
  assert.equal(sessionCleared, 1);
  assert.equal(redirects, 1);
});

test("a stale request cannot sign out a newer account and login redirects do not loop", async () => {
  let currentToken: string | null = "new-account-token";
  let clears = 0;
  let redirects = 0;
  const handle = createExpiredSessionHandler({
    getCurrentIdentity: async () => currentToken ? { accessToken: currentToken, userId: "user-2" } : null,
    signOutLocal: async () => { throw new Error("must not sign out a newer session"); },
    clearPrivateData: () => { clears += 1; },
    preserveHouseholdSelection: () => { clears += 1; },
    setSessionNull: () => { clears += 1; },
    isAtLoginPage: () => true,
    redirectToLogin: () => { redirects += 1; },
  });

  await handle("old-account-token", "user-1");
  assert.equal(clears, 0);
  assert.equal(redirects, 0);
});

test("a project reuses one auth client while different Supabase projects stay isolated", () => {
  const registryBefore = (globalThis as typeof globalThis & { __homiAuthClients?: Map<string, unknown> }).__homiAuthClients;
  (globalThis as typeof globalThis & { __homiAuthClients?: Map<string, unknown> }).__homiAuthClients = new Map();
  try {
    let createCalls = 0;
    const create = () => ({ id: ++createCalls });
    const originalFirst = getOrCreateAuthClient("https://original.supabase.co", "publishable-original", create);
    const originalSecond = getOrCreateAuthClient("https://original.supabase.co", "publishable-original", create);
    const developmentClient = getOrCreateAuthClient("https://development.supabase.co", "publishable-development", create);

    assert.equal(originalFirst, originalSecond);
    assert.notEqual(originalFirst, developmentClient);
    assert.equal(createCalls, 2);
  } finally {
    const globalScope = globalThis as typeof globalThis & { __homiAuthClients?: Map<string, unknown> };
    if (registryBefore) globalScope.__homiAuthClients = registryBefore;
    else delete globalScope.__homiAuthClients;
  }
});
