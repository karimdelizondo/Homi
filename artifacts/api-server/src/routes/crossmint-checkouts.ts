import { Router, type IRouter, type Request } from "express";
import { createHash } from "node:crypto";
import {
  CancelAgentCrossmintCheckoutParams,
  CancelAgentCrossmintCheckoutResponse,
  CreateAgentCrossmintCheckoutParams,
  CreateAgentCrossmintCheckoutResponse,
  GetAgentCrossmintCheckoutParams,
  GetAgentCrossmintCheckoutResponse,
  GetAgentCrossmintReadinessParams,
  GetAgentCrossmintReadinessResponse,
  RespondToAgentCrossmintQuestionBody,
  RespondToAgentCrossmintQuestionParams,
  RespondToAgentCrossmintQuestionResponse,
} from "@workspace/api-zod";
import {
  CrossmintAgentCheckoutError,
  CrossmintAgentCheckoutsAdapter,
  classifyCrossmintSafetyOutcome,
  summarizeCrossmintAction,
  type CrossmintAgentCheckoutDependencies,
  type CrossmintCheckoutContext,
  type CrossmintCheckoutSnapshot,
  type CrossmintCreateCheckoutInput,
  type CrossmintSafeInputResponse,
} from "../lib/crossmint-agent-checkouts";
import {
  authenticate,
  checkDb,
  HttpError,
  requireMember,
  type AuthContext,
} from "../lib/supabase";

type StoredCheckout = {
  id: string;
  household_id: string;
  proposal_id: string;
  proposal_hash: string;
  initiated_by: string;
  approved_by: string;
  run_id: string | null;
  status: string;
  provider_revision: number | null;
  created_at: string;
  updated_at: string;
  proposal_matches?: boolean;
  total_cents?: number;
  retailer?: string;
  start_url?: string;
  lines?: Array<{
    name: string;
    brand: string;
    size: string;
    quantity: number;
    unit_price_cents: number;
    total_cents: number;
    retailer: string;
    product_url: string;
  }>;
  authorization_expires_at?: string;
  response_request_id?: string | null;
  response_message_id?: string | null;
  response_hash?: string | null;
  response_state?: "pending" | "accepted" | null;
};

type RouterDependencies = {
  authenticateRequest: (req: Request) => Promise<AuthContext>;
  requireHouseholdMember: (
    auth: AuthContext,
    householdId: string,
    admin?: boolean,
  ) => Promise<unknown>;
  adapterFactory: (
    overrides?: Partial<CrossmintAgentCheckoutDependencies>,
  ) => CrossmintAgentCheckoutsAdapter;
  isCartOnlyExecutionVerified: () => boolean;
  isProposalPriceCurrencyVerified: () => boolean;
};

// Agent Checkouts has no server-enforced cart-only mode: provider `succeeded`
// means a merchant purchase was confirmed, and payment requests need a separate
// answer flow. Natural-language task instructions are not a safety boundary.
// Keep creation hard-blocked until Homi can guarantee non-payment behavior.
const defaultDependencies: RouterDependencies = {
  authenticateRequest: authenticate,
  requireHouseholdMember: requireMember,
  adapterFactory: (overrides = {}) => new CrossmintAgentCheckoutsAdapter(overrides),
  isCartOnlyExecutionVerified: () => false,
  isProposalPriceCurrencyVerified: () => false,
};

function parse<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid Crossmint checkout request.");
  return result.data as T;
}

function checkCrossmintDb(error: { code?: string; message: string } | null): void {
  if (error && ["PGRST202", "PGRST205", "42P01", "42883"].includes(error.code ?? "")) {
    throw new HttpError(
      503,
      "Crossmint checkout storage is unavailable. Review and manually apply migration 019 before enabling this feature.",
      "CROSSMINT_SETUP_REQUIRED",
    );
  }
  checkDb(error);
}

function mapAdapterError(error: unknown): never {
  if (!(error instanceof CrossmintAgentCheckoutError)) throw error;
  switch (error.code) {
    case "CROSSMINT_DISABLED":
    case "CROSSMINT_NOT_CONFIGURED":
      throw new HttpError(503, "Crossmint checkout is disabled or not configured.", error.code);
    case "CROSSMINT_INVALID_INPUT":
      throw new HttpError(400, error.message, error.code);
    case "CROSSMINT_APPROVAL_REQUIRED":
      throw new HttpError(409, error.message, error.code);
    case "CROSSMINT_ACCESS_DENIED":
      throw new HttpError(403, error.message, error.code);
    case "CROSSMINT_UPSTREAM_ERROR":
      if (error.upstreamStatus === 409) throw new HttpError(409, "Crossmint cannot complete that action.", error.code);
      throw new HttpError(502, error.message, error.code);
  }
}

function objectRecord(value: unknown): Record<string, any> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, any>
    : null;
}

function parseStoredCheckout(value: unknown): StoredCheckout {
  const row = objectRecord(value);
  if (
    !row
    || typeof row.id !== "string"
    || typeof row.household_id !== "string"
    || typeof row.proposal_id !== "string"
    || typeof row.proposal_hash !== "string"
    || typeof row.initiated_by !== "string"
    || typeof row.approved_by !== "string"
    || (row.run_id !== null && typeof row.run_id !== "string")
    || typeof row.status !== "string"
    || typeof row.created_at !== "string"
    || typeof row.updated_at !== "string"
  ) {
    throw new HttpError(
      503,
      "Crossmint checkout storage returned an unexpected record. No provider action was taken.",
      "CROSSMINT_SETUP_REQUIRED",
    );
  }
  return row as StoredCheckout;
}

function checkoutResponse(
  checkout: StoredCheckout,
  status = checkout.status,
  providerRevision = checkout.provider_revision,
  snapshot?: CrossmintCheckoutSnapshot,
) {
  const actionSummary = status === "awaiting_input"
    && snapshot
    && checkout.start_url
    && Number.isSafeInteger(checkout.total_cents)
    ? summarizeCrossmintAction(snapshot, {
      startUrl: checkout.start_url,
      approvedTotalCents: checkout.total_cents!,
    })
    : null;
  return {
    checkoutId: checkout.id,
    proposalId: checkout.proposal_id,
    runId: checkout.run_id,
    status,
    createdAt: checkout.created_at,
    providerRevision,
    safetyOutcome: classifyCrossmintSafetyOutcome(status, snapshot, checkout.run_id),
    ...(actionSummary ? {
      safeQuestion: actionSummary.question,
      paymentRequest: actionSummary.payment,
      actionBlockedReason: actionSummary.blockedReason,
    } : {}),
  };
}

function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 1) {
    throw new HttpError(503, "The approved proposal has an invalid total.", "CROSSMINT_SETUP_REQUIRED");
  }
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function hostMatches(hostname: string, expectedRoot: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  return normalized === expectedRoot || normalized.endsWith(`.${expectedRoot}`);
}

function validateApprovedMerchant(checkout: StoredCheckout): void {
  if (!checkout.start_url || !checkout.retailer || !checkout.lines?.length) {
    throw new HttpError(503, "The approved proposal has no verified retailer link.", "CROSSMINT_SETUP_REQUIRED");
  }
  const retailer = checkout.retailer.trim().toLowerCase();
  const allowedRoots: Record<string, string> = {
    walmart: "walmart.ca",
    "walmart canada": "walmart.ca",
    costco: "costco.ca",
    "costco canada": "costco.ca",
    "amazon": "amazon.ca",
    "amazon.ca": "amazon.ca",
  };
  const expectedRoot = allowedRoots[retailer];
  if (!expectedRoot) {
    throw new HttpError(409, "This retailer has not been verified for Homi checkout.", "CROSSMINT_MERCHANT_UNVERIFIED");
  }
  let approvedUrl: URL;
  try {
    approvedUrl = new URL(checkout.start_url);
  } catch {
    throw new HttpError(409, "The approved retailer link is invalid.", "CROSSMINT_MERCHANT_UNVERIFIED");
  }
  if (
    approvedUrl.protocol !== "https:"
    || approvedUrl.username
    || approvedUrl.password
    || !hostMatches(approvedUrl.hostname, expectedRoot)
  ) {
    throw new HttpError(409, "The approved retailer link does not match the selected merchant.", "CROSSMINT_MERCHANT_UNVERIFIED");
  }
  for (const line of checkout.lines) {
    let itemUrl: URL;
    try {
      itemUrl = new URL(line.product_url);
    } catch {
      throw new HttpError(409, "An approved item link is invalid.", "CROSSMINT_MERCHANT_UNVERIFIED");
    }
    if (
      itemUrl.protocol !== "https:"
      || itemUrl.username
      || itemUrl.password
      || !hostMatches(itemUrl.hostname, expectedRoot)
    ) {
      throw new HttpError(409, "An approved item link does not match the selected merchant.", "CROSSMINT_MERCHANT_UNVERIFIED");
    }
  }
}

function validateReservation(value: unknown): StoredCheckout {
  const result = objectRecord(value);
  if (result?.refused === true) {
    const reason = typeof result.reason === "string"
      ? result.reason
      : "The approved proposal is not eligible for Crossmint checkout.";
    throw new HttpError(409, reason, "CROSSMINT_APPROVAL_REQUIRED");
  }
  if (result?.refused !== false) {
    throw new HttpError(
      503,
      "Homi could not verify the Crossmint reservation. No provider action was taken.",
      "CROSSMINT_SETUP_REQUIRED",
    );
  }
  return parseStoredCheckout(result.checkout);
}

function buildTask(checkout: StoredCheckout): string {
  if (!checkout.lines?.length || !checkout.retailer) {
    throw new HttpError(503, "The approved proposal has no checkout-ready items.", "CROSSMINT_SETUP_REQUIRED");
  }
  validateApprovedMerchant(checkout);
  let lineTotalCents = 0;
  const itemLines = checkout.lines.map((line) => {
    if (
      !line.name
      || !line.brand
      || !line.size
      || !Number.isInteger(line.quantity)
      || line.quantity < 1
      || !Number.isSafeInteger(line.unit_price_cents)
      || !Number.isSafeInteger(line.total_cents)
      || line.unit_price_cents < 0
      || line.total_cents !== line.unit_price_cents * line.quantity
      || line.retailer !== checkout.retailer
    ) {
      throw new HttpError(503, "Approved item details are invalid for checkout.", "CROSSMINT_SETUP_REQUIRED");
    }
    lineTotalCents += line.total_cents;
    if (!Number.isSafeInteger(lineTotalCents)) {
      throw new HttpError(503, "The approved proposal total is invalid.", "CROSSMINT_SETUP_REQUIRED");
    }
    return `- ${line.quantity} package(s): ${line.brand} ${line.name}, ${line.size}; approved listed amount CAD $${formatCents(line.total_cents)}.`;
  });
  if (!Number.isSafeInteger(checkout.total_cents) || checkout.total_cents !== lineTotalCents) {
    throw new HttpError(409, "The approved proposal total does not match its exact line items.", "CROSSMINT_PROPOSAL_CHANGED");
  }
  return [
    `Prepare a cart at ${checkout.retailer} using only the exact approved items below.`,
    ...itemLines,
    `The approved Homi proposal cap is CAD $${formatCents(checkout.total_cents ?? 0)}.`,
    "Do not substitute products, exceed the cap, place or submit an order, enter or submit payment details, or make a payment.",
    "Stop at the payment step and wait for the household administrator. If any exact item, price, or currency cannot be confirmed, stop without proceeding.",
  ].join("\n");
}

function assertRunContextMatches(checkout: StoredCheckout, context: CrossmintCheckoutContext): void {
  if (
    context.householdId !== checkout.household_id
    || context.proposalId !== checkout.proposal_id
    || context.proposalHash !== checkout.proposal_hash
    || context.userId !== checkout.initiated_by
    || !checkout.run_id
  ) {
    throw new Error("Crossmint run does not match the stored Homi reservation.");
  }
}

async function loadStoredCheckout(
  auth: AuthContext,
  householdId: string,
  proposalId: string,
): Promise<{ checkout: StoredCheckout; proposalMatches: boolean }> {
  const { data, error } = await auth.db.rpc("homi_agent_crossmint_get", {
    p_household_id: householdId,
    p_proposal_id: proposalId,
  });
  checkCrossmintDb(error);
  const result = objectRecord(data);
  if (!result || result.found !== true) {
    throw new HttpError(404, "No Crossmint checkout exists for this proposal.");
  }
  const checkout = parseStoredCheckout(result.checkout);
  if (checkout.household_id !== householdId || checkout.proposal_id !== proposalId) {
    throw new HttpError(404, "No Crossmint checkout exists for this proposal.");
  }
  return { checkout, proposalMatches: result.checkout?.proposal_matches === true };
}

export function createCrossmintCheckoutRouter(
  dependencies: Partial<RouterDependencies> = {},
): IRouter {
  const deps = { ...defaultDependencies, ...dependencies };
  const router: IRouter = Router();

  router.get(
    "/households/:householdId/purchasing-agent/crossmint-readiness",
    async (req, res): Promise<void> => {
      const params = parse(GetAgentCrossmintReadinessParams, req.params);
      const auth = await deps.authenticateRequest(req);
      await deps.requireHouseholdMember(auth, params.householdId);
      const adapter = deps.adapterFactory();
      const { data, error } = await auth.db.rpc("homi_agent_crossmint_readiness", {
        p_household_id: params.householdId,
      });
      const missingMigration = Boolean(error)
        && ["PGRST202", "PGRST205", "42P01", "42883"].includes(error!.code ?? "");
      const migration019Available = !missingMigration
        && objectRecord(data)?.available === true;
      if (error && !missingMigration) checkDb(error);
      res.json(GetAgentCrossmintReadinessResponse.parse({
        apiKeyAvailable: adapter.configurationStatus().apiKeyAvailable,
        enabled: adapter.configurationStatus().enabled,
        migration019Available,
        cartOnlyGateOpen: deps.isCartOnlyExecutionVerified(),
        proposalPriceCurrencyVerified: deps.isProposalPriceCurrencyVerified(),
        liveModeAvailable: false,
        requiredServerScopes: [
          "agent-checkouts.create",
          "agent-checkouts.read",
          "agent-checkouts.update",
          "agent-checkouts.cancel",
        ],
        optionalServerScopes: [
          "agent-checkouts.browser-profiles.create (only if Homi later supports merchant profiles)",
        ],
      }));
    },
  );

  router.post(
    "/households/:householdId/purchasing-agent/proposals/:proposalId/crossmint-checkout",
    async (req, res): Promise<void> => {
      const params = parse(CreateAgentCrossmintCheckoutParams, req.params);
      const auth = await deps.authenticateRequest(req);
      await deps.requireHouseholdMember(auth, params.householdId, true);
      const adapter = deps.adapterFactory();
      if (!adapter.configurationStatus().ready) {
        throw new HttpError(
          503,
          "Crossmint checkout is disabled. No retailer checkout was started.",
          "CROSSMINT_DISABLED",
        );
      }
      if (!deps.isCartOnlyExecutionVerified()) {
        throw new HttpError(
          503,
          "Crossmint creation is blocked: Homi cannot guarantee cart-only behavior. Crossmint can complete a retailer purchase, and a CAD limit does not protect a different-currency charge. No session was started.",
          "CROSSMINT_CART_ONLY_UNSAFE",
        );
      }
      if (!deps.isProposalPriceCurrencyVerified()) {
        throw new HttpError(
          503,
          "Crossmint creation is blocked because this proposal has no verified retailer price and currency provenance. No session was started.",
          "CROSSMINT_PRICE_CURRENCY_UNVERIFIED",
        );
      }

      const { data, error } = await auth.db.rpc("homi_agent_crossmint_reserve", {
        p_household_id: params.householdId,
        p_proposal_id: params.proposalId,
      });
      checkCrossmintDb(error);
      const reservation = validateReservation(data);
      if (
        reservation.household_id !== params.householdId
        || reservation.proposal_id !== params.proposalId
        || reservation.initiated_by !== auth.userId
        || !reservation.start_url
        || !reservation.total_cents
        || !reservation.authorization_expires_at
      ) {
        throw new HttpError(
          503,
          "Homi could not validate the approved checkout reservation. No provider action was taken.",
          "CROSSMINT_SETUP_REQUIRED",
        );
      }

      const createInput: CrossmintCreateCheckoutInput = {
        context: {
          householdId: reservation.household_id,
          proposalId: reservation.proposal_id,
          proposalHash: reservation.proposal_hash,
          userId: auth.userId,
        },
        startUrl: reservation.start_url,
        task: buildTask(reservation),
        maxCost: { amount: formatCents(reservation.total_cents), currency: "CAD" },
      };
      const providerAdapter = deps.adapterFactory({
        verifyAdminApproval: async (input) => {
          if (
            input.context.proposalHash !== reservation.proposal_hash
            || input.context.householdId !== reservation.household_id
            || input.context.proposalId !== reservation.proposal_id
            || input.context.userId !== auth.userId
            || input.startUrl !== reservation.start_url
            || input.maxCost.amount !== formatCents(reservation.total_cents!)
            || input.maxCost.currency !== "CAD"
          ) {
            throw new Error("The requested checkout no longer matches its reserved proposal.");
          }
          const { data: verified, error: verificationError } = await auth.db.rpc(
            "homi_agent_crossmint_validate_start",
            {
              p_household_id: reservation.household_id,
              p_proposal_id: reservation.proposal_id,
              p_proposal_hash: reservation.proposal_hash,
            },
          );
          checkCrossmintDb(verificationError);
          const approval = objectRecord(verified);
          if (
            approval?.authorized !== true
            || approval.admin_user_id !== reservation.approved_by
            || approval.proposal_hash !== reservation.proposal_hash
            || approval.expires_at !== reservation.authorization_expires_at
          ) {
            throw new HttpError(
              409,
              typeof approval?.reason === "string"
                ? approval.reason
                : "The saved administrator approval is no longer current.",
              "CROSSMINT_APPROVAL_REQUIRED",
            );
          }
          return {
            decision: "approved",
            adminUserId: approval.admin_user_id,
            proposalHash: approval.proposal_hash,
            expiresAt: approval.expires_at,
          };
        },
      });

      let providerRun;
      try {
        providerRun = await providerAdapter.createCheckout(createInput);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        req.log?.warn({
          errorCode: error instanceof CrossmintAgentCheckoutError ? error.code : "UNKNOWN",
          householdId: params.householdId,
          proposalId: params.proposalId,
        }, "Crossmint run creation did not complete; reservation remains to prevent duplicate runs.");
        mapAdapterError(error);
      }

      const { data: attached, error: attachError } = await auth.db.rpc(
        "homi_agent_crossmint_attach_run",
        {
          p_household_id: params.householdId,
          p_proposal_id: params.proposalId,
          p_run_id: providerRun.runId,
          p_status: providerRun.status,
          p_provider_revision: providerRun.revision ?? null,
        },
      );
      checkCrossmintDb(attachError);
      const attachResult = objectRecord(attached);
      const attachedCheckout = objectRecord(attachResult?.checkout);
      if (
        !attachedCheckout
        || attachedCheckout.id !== reservation.id
        || attachedCheckout.run_id !== providerRun.runId
      ) {
        throw new HttpError(
          503,
          "Crossmint started a run but Homi could not save its ID. Do not retry; the reservation blocks duplicates.",
          "CROSSMINT_ATTACH_REQUIRED",
        );
      }
      res.status(201).json(CreateAgentCrossmintCheckoutResponse.parse(
        checkoutResponse(
          { ...reservation, run_id: providerRun.runId },
          providerRun.status,
          providerRun.revision ?? null,
          providerRun,
        ),
      ));
    },
  );

  router.get(
    "/households/:householdId/purchasing-agent/proposals/:proposalId/crossmint-checkout",
    async (req, res): Promise<void> => {
      const params = parse(GetAgentCrossmintCheckoutParams, req.params);
      const auth = await deps.authenticateRequest(req);
      await deps.requireHouseholdMember(auth, params.householdId);
      const adapter = deps.adapterFactory();
      if (!adapter.configurationStatus().ready) {
        throw new HttpError(503, "Crossmint checkout is disabled.", "CROSSMINT_DISABLED");
      }
      const { checkout, proposalMatches } = await loadStoredCheckout(
        auth,
        params.householdId,
        params.proposalId,
      );
      if (!proposalMatches) {
        throw new HttpError(
          409,
          "This proposal changed after approval. Stop checkout and ask an administrator to review it.",
          "CROSSMINT_PROPOSAL_CHANGED",
        );
      }
      if (!checkout.run_id) {
        res.json(GetAgentCrossmintCheckoutResponse.parse(checkoutResponse(checkout)));
        return;
      }
      const providerAdapter = deps.adapterFactory({
        verifyRunAccess: async (_operation, context) => {
          assertRunContextMatches(checkout, context);
        },
      });
      let snapshot;
      try {
        snapshot = await providerAdapter.getCheckout({
          householdId: checkout.household_id,
          proposalId: checkout.proposal_id,
          proposalHash: checkout.proposal_hash,
          userId: checkout.initiated_by,
          runId: checkout.run_id,
        });
      } catch (error) {
        mapAdapterError(error);
      }
      if (snapshot.runId !== checkout.run_id) {
        throw new HttpError(502, "Crossmint returned a different run than Homi saved.");
      }
      res.json(GetAgentCrossmintCheckoutResponse.parse(
        checkoutResponse(checkout, snapshot.status, snapshot.revision ?? null, snapshot),
      ));
    },
  );

  router.post(
    "/households/:householdId/purchasing-agent/proposals/:proposalId/crossmint-checkout/messages",
    async (req, res): Promise<void> => {
      const params = parse(RespondToAgentCrossmintQuestionParams, req.params);
      const body = parse(RespondToAgentCrossmintQuestionBody, req.body);
      const auth = await deps.authenticateRequest(req);
      await deps.requireHouseholdMember(auth, params.householdId, true);
      const adapter = deps.adapterFactory();
      if (!adapter.configurationStatus().ready) {
        throw new HttpError(503, "Crossmint checkout is disabled.", "CROSSMINT_DISABLED");
      }
      if (!deps.isCartOnlyExecutionVerified()) {
        throw new HttpError(
          503,
          "Retailer questions cannot be answered until cart-only behavior is independently verified. Payment requests are never answered by Homi.",
          "CROSSMINT_CART_ONLY_UNSAFE",
        );
      }

      const { checkout, proposalMatches } = await loadStoredCheckout(
        auth,
        params.householdId,
        params.proposalId,
      );
      if (!proposalMatches) {
        throw new HttpError(409, "The approved proposal is no longer current.", "CROSSMINT_PROPOSAL_CHANGED");
      }
      if (!checkout.run_id || checkout.initiated_by !== auth.userId) {
        throw new HttpError(403, "Only the initiating household administrator can answer this checkout.", "CROSSMINT_ACCESS_DENIED");
      }
      if (!checkout.start_url || !Number.isSafeInteger(checkout.total_cents)) {
        throw new HttpError(503, "The exact approved proposal details are unavailable.", "CROSSMINT_SETUP_REQUIRED");
      }
      const approvedTotalCents = checkout.total_cents!;

      const runContext: CrossmintCheckoutContext & { runId: string } = {
        householdId: checkout.household_id,
        proposalId: checkout.proposal_id,
        proposalHash: checkout.proposal_hash,
        userId: checkout.initiated_by,
        runId: checkout.run_id,
      };
      const providerAdapter = deps.adapterFactory({
        verifyRunAccess: async (_operation, context) => assertRunContextMatches(checkout, context),
      });
      let snapshot: CrossmintCheckoutSnapshot;
      try {
        snapshot = await providerAdapter.getCheckout(runContext);
      } catch (error) {
        mapAdapterError(error);
      }
      if (snapshot.runId !== checkout.run_id || snapshot.status !== "awaiting_input") {
        throw new HttpError(409, "The retailer is no longer waiting for this answer. Refresh the checkout status.", "CROSSMINT_REQUEST_STALE");
      }
      const action = summarizeCrossmintAction(snapshot, {
        startUrl: checkout.start_url,
        approvedTotalCents,
      });
      const question = action.question;
      if (
        !question
        || action.payment
        || action.blockedReason
        || question.requestId !== body.requestId
        || question.field.key !== body.answerField
      ) {
        throw new HttpError(
          409,
          action.blockedReason ?? "This retailer request is not an approved non-sensitive choice.",
          "CROSSMINT_INPUT_UNSAFE",
        );
      }
      if (question.expiresAt && Date.parse(question.expiresAt) <= Date.now()) {
        throw new HttpError(409, "The retailer question expired. Refresh status before continuing.", "CROSSMINT_REQUEST_STALE");
      }
      const option = question.field.options.find((entry) => entry.value === body.answer);
      if (!option || option.disabled) {
        throw new HttpError(400, "Choose one of the currently available options.", "CROSSMINT_INVALID_INPUT");
      }

      const answer: CrossmintSafeInputResponse = {
        requestId: body.requestId,
        messageId: body.messageId,
        fieldKey: question.field.key,
        answer: body.answer,
      };
      const answerHash = createHash("sha256")
        .update(JSON.stringify({ fieldKey: answer.fieldKey, answer: answer.answer }))
        .digest("hex");
      const { data: reservationData, error: reservationError } = await auth.db.rpc(
        "homi_agent_crossmint_reserve_input",
        {
          p_household_id: params.householdId,
          p_proposal_id: params.proposalId,
          p_request_id: body.requestId,
          p_message_id: body.messageId,
          p_answer_hash: answerHash,
        },
      );
      checkCrossmintDb(reservationError);
      const inputReservation = objectRecord(reservationData);
      if (inputReservation?.accepted === true) {
        const response = checkoutResponse(checkout, snapshot.status, snapshot.revision ?? null, snapshot);
        response.safeQuestion = null;
        response.actionBlockedReason = "This answer was already accepted. Homi is waiting for the next retailer status.";
        res.json(RespondToAgentCrossmintQuestionResponse.parse(response));
        return;
      }
      if (inputReservation?.inProgress === true) {
        throw new HttpError(409, "This answer is already being sent. Refresh status before retrying.", "CROSSMINT_INPUT_IN_PROGRESS");
      }
      if (inputReservation?.allowed !== true) {
        throw new HttpError(
          409,
          typeof inputReservation?.reason === "string"
            ? inputReservation.reason
            : "The current proposal approval does not permit this response.",
          "CROSSMINT_APPROVAL_REQUIRED",
        );
      }

      try {
        await providerAdapter.respondToSafeQuestion(runContext, answer);
      } catch (error) {
        mapAdapterError(error);
      }
      const { data: completed, error: completionError } = await auth.db.rpc(
        "homi_agent_crossmint_finish_input",
        {
          p_household_id: params.householdId,
          p_proposal_id: params.proposalId,
          p_request_id: body.requestId,
          p_message_id: body.messageId,
          p_answer_hash: answerHash,
        },
      );
      checkCrossmintDb(completionError);
      if (objectRecord(completed)?.accepted !== true) {
        throw new HttpError(503, "Crossmint accepted the answer, but Homi could not confirm its saved retry state. Reuse the same answer ID; do not create a new message.", "CROSSMINT_INPUT_UNCERTAIN");
      }
      const response = checkoutResponse(checkout, snapshot.status, snapshot.revision ?? null, snapshot);
      response.safeQuestion = null;
      response.actionBlockedReason = "Your choice was sent. Homi is waiting for the retailer's updated status.";
      res.json(RespondToAgentCrossmintQuestionResponse.parse(response));
    },
  );

  router.delete(
    "/households/:householdId/purchasing-agent/proposals/:proposalId/crossmint-checkout",
    async (req, res): Promise<void> => {
      const params = parse(CancelAgentCrossmintCheckoutParams, req.params);
      const auth = await deps.authenticateRequest(req);
      await deps.requireHouseholdMember(auth, params.householdId, true);
      const adapter = deps.adapterFactory();
      if (!adapter.configurationStatus().ready) {
        throw new HttpError(503, "Crossmint checkout is disabled.", "CROSSMINT_DISABLED");
      }
      const { checkout } = await loadStoredCheckout(auth, params.householdId, params.proposalId);
      if (!checkout.run_id) {
        throw new HttpError(
          409,
          "Homi has no confirmed Crossmint run ID. Do not create another run; contact an administrator to review this reservation.",
          "CROSSMINT_RUN_UNCONFIRMED",
        );
      }
      const providerAdapter = deps.adapterFactory({
        verifyRunAccess: async (_operation, context) => {
          assertRunContextMatches(checkout, context);
        },
      });
      try {
        await providerAdapter.cancelCheckout({
          householdId: checkout.household_id,
          proposalId: checkout.proposal_id,
          proposalHash: checkout.proposal_hash,
          userId: checkout.initiated_by,
          runId: checkout.run_id,
        });
      } catch (error) {
        mapAdapterError(error);
      }
      res.status(202).json(CancelAgentCrossmintCheckoutResponse.parse(
        checkoutResponse(checkout, "cancel_requested", checkout.provider_revision),
      ));
    },
  );

  return router;
}

export default createCrossmintCheckoutRouter();
