const CROSSMINT_AGENT_CHECKOUTS_URL =
  "https://www.crossmint.com/api/unstable/agent-checkouts";
const REQUEST_TIMEOUT_MS = 15_000;

const CHECKOUT_STATUSES = new Set([
  "queued",
  "running",
  "awaiting_input",
  "succeeded",
  "blocked",
  "failed",
  "cancelled",
]);

export type CrossmintCheckoutContext = {
  householdId: string;
  proposalId: string;
  proposalHash: string;
  userId: string;
};

export type CrossmintCostLimit = {
  amount: string;
  currency: string;
};

export type CrossmintCreateCheckoutInput = {
  context: CrossmintCheckoutContext;
  startUrl: string;
  task: string;
  maxCost: CrossmintCostLimit;
  browserProfileId?: string;
  buyerProfileId?: string;
  merchantGuidance?: string;
};

export type VerifiedCrossmintApproval = {
  decision: "approved";
  adminUserId: string;
  proposalHash: string;
  expiresAt: string;
};

export type CrossmintCheckoutSnapshot = {
  runId: string;
  status: string;
  revision?: number;
  createdAt?: string;
  requiredAction?: unknown;
  result?: unknown;
  [key: string]: unknown;
};

export type CrossmintSafetyOutcome =
  | "reservation_unconfirmed"
  | "in_progress"
  | "input_required"
  | "payment_blocked"
  | "currency_unverified"
  | "currency_mismatch"
  | "purchase_reported"
  | "blocked"
  | "failed"
  | "uncertain"
  | "cancel_requested"
  | "cancelled";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * Crossmint's `succeeded` status means the merchant confirmed a purchase.
 * Homi currently has no supported, server-enforced cart-only continuation, so
 * this classifier never treats a successful run as cart preparation.
 */
export function classifyCrossmintSafetyOutcome(
  status: string,
  snapshot?: CrossmintCheckoutSnapshot | null,
  runId?: string | null,
): CrossmintSafetyOutcome {
  if (status === "starting" && !runId) return "reservation_unconfirmed";
  if (status === "queued" || status === "running" || status === "starting") {
    return "in_progress";
  }
  if (status === "awaiting_input") {
    const action = record(snapshot?.requiredAction);
    const request = record(action?.request);
    const interaction = record(request?.interaction) ?? record(action?.interaction);
    if (interaction?.kind !== "payment") return "input_required";

    const amount = record(interaction.amount);
    const currency = typeof amount?.currency === "string"
      ? amount.currency.trim().toUpperCase()
      : "";
    if (!/^[A-Z]{3}$/.test(currency)) return "currency_unverified";
    if (currency !== "CAD") return "currency_mismatch";
    return "payment_blocked";
  }
  if (status === "succeeded") return "purchase_reported";
  if (status === "blocked") return "blocked";
  if (status === "cancel_requested") return "cancel_requested";
  if (status === "cancelled") return "cancelled";
  if (status === "failed") {
    const result = record(snapshot?.result);
    const reason = snapshot?.reason ?? result?.reason;
    return reason === "reconciliation_required" ? "uncertain" : "failed";
  }
  return "uncertain";
}

export type CrossmintCancelAcknowledgement = {
  runId: string;
  status: "accepted";
};

export type CrossmintRunAccessContext = CrossmintCheckoutContext & {
  runId: string;
};

export type CrossmintAgentCheckoutDependencies = {
  getApiKey?: () => string | undefined;
  isEnabled?: () => boolean;
  fetcher?: typeof fetch;
  /**
   * Must use trusted server-side household/proposal state to verify a current
   * admin decision for this exact proposal and checkout specification. Never
   * derive approval from a client-supplied flag or the agent's message.
   */
  verifyAdminApproval?: (
    input: CrossmintCreateCheckoutInput,
  ) => Promise<VerifiedCrossmintApproval>;
  /**
   * Must verify that the authenticated user can access this run in this
   * household. The callback must enforce the app's role rules for cancellation.
   */
  verifyRunAccess?: (
    operation: "read" | "cancel",
    context: CrossmintRunAccessContext,
  ) => Promise<void>;
};

export type CrossmintConfigurationStatus = {
  enabled: boolean;
  apiKeyAvailable: boolean;
  ready: boolean;
};

export class CrossmintAgentCheckoutError extends Error {
  constructor(
    message: string,
    readonly code:
      | "CROSSMINT_DISABLED"
      | "CROSSMINT_NOT_CONFIGURED"
      | "CROSSMINT_INVALID_INPUT"
      | "CROSSMINT_APPROVAL_REQUIRED"
      | "CROSSMINT_ACCESS_DENIED"
      | "CROSSMINT_UPSTREAM_ERROR",
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = "CrossmintAgentCheckoutError";
  }
}

export function getCrossmintConfigurationStatus(
  env: NodeJS.ProcessEnv = process.env,
): CrossmintConfigurationStatus {
  const enabled = env.CROSSMINT_AGENT_CHECKOUTS_ENABLED === "true";
  const apiKeyAvailable = Boolean(env.CROSSMINT_API_KEY?.trim());
  return {
    enabled,
    apiKeyAvailable,
    ready: enabled && apiKeyAvailable,
  };
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validateContext(context: CrossmintCheckoutContext): void {
  if (
    !context
    || !isUuid(context.householdId)
    || !isUuid(context.proposalId)
    || !isUuid(context.userId)
    || !/^[0-9a-f]{64}$/i.test(context.proposalHash)
  ) {
    throw new CrossmintAgentCheckoutError(
      "A valid household, user, proposal, and proposal hash are required.",
      "CROSSMINT_INVALID_INPUT",
    );
  }
}

function validateCreateInput(input: CrossmintCreateCheckoutInput): void {
  validateContext(input.context);
  let startUrl: URL;
  try {
    startUrl = new URL(input.startUrl);
  } catch {
    throw new CrossmintAgentCheckoutError(
      "The approved retailer link must be a valid HTTPS URL.",
      "CROSSMINT_INVALID_INPUT",
    );
  }
  if (startUrl.protocol !== "https:" || startUrl.username || startUrl.password) {
    throw new CrossmintAgentCheckoutError(
      "The approved retailer link must be a valid HTTPS URL.",
      "CROSSMINT_INVALID_INPUT",
    );
  }
  if (
    typeof input.task !== "string"
    || input.task.trim().length === 0
    || input.task.length > 20_000
    || !input.maxCost
    || !/^(?:0\.(?=\d*[1-9])\d{1,6}|[1-9]\d{0,14}(?:\.\d{1,6})?)$/.test(input.maxCost.amount)
    || !/^[A-Z]{3}$/.test(input.maxCost.currency)
  ) {
    throw new CrossmintAgentCheckoutError(
      "The checkout task and spending limit are invalid.",
      "CROSSMINT_INVALID_INPUT",
    );
  }
  for (const profileId of [input.browserProfileId, input.buyerProfileId]) {
    if (profileId !== undefined && !isUuid(profileId)) {
      throw new CrossmintAgentCheckoutError(
        "The Crossmint profile ID is invalid.",
        "CROSSMINT_INVALID_INPUT",
      );
    }
  }
  if (
    input.merchantGuidance !== undefined
    && (input.merchantGuidance.trim().length === 0 || input.merchantGuidance.length > 20_000)
  ) {
    throw new CrossmintAgentCheckoutError(
      "Merchant guidance must contain 1–20,000 characters.",
      "CROSSMINT_INVALID_INPUT",
    );
  }
}

function validateRunId(runId: string): void {
  if (typeof runId !== "string" || runId.trim().length === 0 || runId.length > 256) {
    throw new CrossmintAgentCheckoutError(
      "A valid Crossmint checkout run ID is required.",
      "CROSSMINT_INVALID_INPUT",
    );
  }
}

function parseObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new CrossmintAgentCheckoutError(
      "Crossmint returned an unexpected response.",
      "CROSSMINT_UPSTREAM_ERROR",
    );
  }
  return value as Record<string, unknown>;
}

function parseCheckoutSnapshot(value: unknown): CrossmintCheckoutSnapshot {
  const body = parseObject(value);
  if (
    typeof body.runId !== "string"
    || typeof body.status !== "string"
    || !CHECKOUT_STATUSES.has(body.status)
  ) {
    throw new CrossmintAgentCheckoutError(
      "Crossmint returned an unexpected checkout status.",
      "CROSSMINT_UPSTREAM_ERROR",
    );
  }
  if (body.revision !== undefined && !Number.isSafeInteger(body.revision)) {
    throw new CrossmintAgentCheckoutError(
      "Crossmint returned an invalid checkout revision.",
      "CROSSMINT_UPSTREAM_ERROR",
    );
  }
  return body as CrossmintCheckoutSnapshot;
}

export class CrossmintAgentCheckoutsAdapter {
  private readonly getApiKey: () => string | undefined;
  private readonly isEnabled: () => boolean;
  private readonly fetcher: typeof fetch;
  private readonly verifyAdminApproval?: CrossmintAgentCheckoutDependencies["verifyAdminApproval"];
  private readonly verifyRunAccess?: CrossmintAgentCheckoutDependencies["verifyRunAccess"];

  constructor(dependencies: CrossmintAgentCheckoutDependencies = {}) {
    this.getApiKey = dependencies.getApiKey ?? (() => process.env.CROSSMINT_API_KEY);
    this.isEnabled = dependencies.isEnabled
      ?? (() => process.env.CROSSMINT_AGENT_CHECKOUTS_ENABLED === "true");
    this.fetcher = dependencies.fetcher ?? fetch;
    this.verifyAdminApproval = dependencies.verifyAdminApproval;
    this.verifyRunAccess = dependencies.verifyRunAccess;
  }

  configurationStatus(): CrossmintConfigurationStatus {
    const enabled = this.isEnabled();
    const apiKeyAvailable = Boolean(this.getApiKey()?.trim());
    return { enabled, apiKeyAvailable, ready: enabled && apiKeyAvailable };
  }

  async createCheckout(input: CrossmintCreateCheckoutInput): Promise<CrossmintCheckoutSnapshot> {
    this.assertReady();
    validateCreateInput(input);
    if (!this.verifyAdminApproval) {
      throw new CrossmintAgentCheckoutError(
        "Checkout creation requires a server-verified household administrator approval.",
        "CROSSMINT_APPROVAL_REQUIRED",
      );
    }

    const approval = await this.verifyAdminApproval(input);
    const expiry = approval && typeof approval.expiresAt === "string"
      ? Date.parse(approval.expiresAt)
      : Number.NaN;
    if (
      !approval
      || approval.decision !== "approved"
      || typeof approval.adminUserId !== "string"
      || approval.adminUserId.trim().length === 0
      || typeof approval.proposalHash !== "string"
      || approval.proposalHash.toLowerCase() !== input.context.proposalHash.toLowerCase()
      || !Number.isFinite(expiry)
      || expiry <= Date.now()
    ) {
      throw new CrossmintAgentCheckoutError(
        "A current administrator approval for this exact proposal is required.",
        "CROSSMINT_APPROVAL_REQUIRED",
      );
    }

    const payload: Record<string, unknown> = {
      request: {
        startUrl: input.startUrl,
        task: input.task,
      },
      constraints: { maxCost: input.maxCost },
      browser: {
        location: { type: "country", countryCode: "CA" },
      },
    };
    if (input.browserProfileId) {
      payload.browser = {
        profileId: input.browserProfileId,
        location: { type: "country", countryCode: "CA" },
      };
    }
    if (input.buyerProfileId) payload.buyerProfileId = input.buyerProfileId;
    if (input.merchantGuidance) payload.merchantGuidance = input.merchantGuidance;

    const response = await this.request(
      "",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-crossmint-user-id": input.context.userId,
        },
        body: JSON.stringify(payload),
      },
    );
    return parseCheckoutSnapshot(response);
  }

  async getCheckout(
    context: CrossmintRunAccessContext,
  ): Promise<CrossmintCheckoutSnapshot> {
    this.assertReady();
    this.validateRunAccessContext(context);
    await this.assertRunAccess("read", context);
    const response = await this.request(`/${encodeURIComponent(context.runId)}`, {
      method: "GET",
      headers: { "x-crossmint-user-id": context.userId },
    });
    return parseCheckoutSnapshot(response);
  }

  async cancelCheckout(
    context: CrossmintRunAccessContext,
  ): Promise<CrossmintCancelAcknowledgement> {
    this.assertReady();
    this.validateRunAccessContext(context);
    await this.assertRunAccess("cancel", context);
    const response = parseObject(await this.request(
      `/${encodeURIComponent(context.runId)}/cancel`,
      {
        method: "POST",
        headers: { "x-crossmint-user-id": context.userId },
      },
    ));
    if (response.runId !== context.runId || response.status !== "accepted") {
      throw new CrossmintAgentCheckoutError(
        "Crossmint returned an unexpected cancellation acknowledgement.",
        "CROSSMINT_UPSTREAM_ERROR",
      );
    }
    return { runId: context.runId, status: "accepted" };
  }

  private validateRunAccessContext(context: CrossmintRunAccessContext): void {
    validateContext(context);
    validateRunId(context.runId);
  }

  private async assertRunAccess(
    operation: "read" | "cancel",
    context: CrossmintRunAccessContext,
  ): Promise<void> {
    if (!this.verifyRunAccess) {
      throw new CrossmintAgentCheckoutError(
        "Access to this household checkout could not be verified.",
        "CROSSMINT_ACCESS_DENIED",
      );
    }
    try {
      await this.verifyRunAccess(operation, context);
    } catch {
      throw new CrossmintAgentCheckoutError(
        "Access to this household checkout could not be verified.",
        "CROSSMINT_ACCESS_DENIED",
      );
    }
  }

  private assertReady(): void {
    if (!this.isEnabled()) {
      throw new CrossmintAgentCheckoutError(
        "Crossmint Agent Checkouts are disabled.",
        "CROSSMINT_DISABLED",
      );
    }
    if (!this.getApiKey()?.trim()) {
      throw new CrossmintAgentCheckoutError(
        "Crossmint server configuration is incomplete.",
        "CROSSMINT_NOT_CONFIGURED",
      );
    }
  }

  private async request(path: string, init: RequestInit): Promise<unknown> {
    const apiKey = this.getApiKey()?.trim();
    if (!apiKey) {
      throw new CrossmintAgentCheckoutError(
        "Crossmint server configuration is incomplete.",
        "CROSSMINT_NOT_CONFIGURED",
      );
    }

    let response: Response;
    try {
      response = await this.fetcher(`${CROSSMINT_AGENT_CHECKOUTS_URL}${path}`, {
        ...init,
        headers: {
          ...init.headers,
          "x-api-key": apiKey,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new CrossmintAgentCheckoutError(
        "Crossmint could not be reached. No checkout status was assumed.",
        "CROSSMINT_UPSTREAM_ERROR",
      );
    }

    if (!response.ok) {
      throw new CrossmintAgentCheckoutError(
        "Crossmint rejected the checkout request.",
        "CROSSMINT_UPSTREAM_ERROR",
        response.status,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new CrossmintAgentCheckoutError(
        "Crossmint returned an unreadable response.",
        "CROSSMINT_UPSTREAM_ERROR",
        response.status,
      );
    }
  }
}
