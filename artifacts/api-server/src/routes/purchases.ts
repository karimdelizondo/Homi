import { Router, type IRouter, type Request } from "express";
import {
  CreatePurchaseProposalBody,
  CreatePurchaseProposalParams,
  CreatePurchaseProposalResponse,
  ConfirmPurchaseContributionBody,
  ConfirmPurchaseContributionParams,
  ConfirmPurchaseContributionResponse,
  DecidePurchaseProposalBody,
  DecidePurchaseProposalParams,
  DecidePurchaseProposalResponse,
  ListPurchasesParams,
  ListPurchasesResponse,
  ReconcilePendingPurchaseContributionsParams,
  ReconcilePendingPurchaseContributionsResponse,
  RecordSimulatedPurchaseBody,
  RecordSimulatedPurchaseParams,
  RecordSimulatedPurchaseResponse,
  StartPurchaseContributionBody,
  StartPurchaseContributionParams,
  StartPurchaseContributionResponse,
} from "@workspace/api-zod";
import { authenticate, checkDb, HttpError, requireMember } from "../lib/supabase";
import { assertExactEqualSplit } from "../lib/expense-splits";
import { requirePaidPurchaseContributions } from "../lib/purchase-contribution-gate";
import {
  calculatePackageTotalCents,
  defaultUnitsPerPackage,
  parseCadPriceCents,
  validatePurchasePackageTerms,
} from "../lib/purchase-inventory";
import {
  getHouseholdMonthWindow,
  summarizeMonthlyPurchaseRecords,
  type RecordedPurchase,
} from "../lib/monthly-purchase-budget";
import {
  createServiceSupabaseClient,
  checkoutSessionMatchesSavedContribution,
  findLatestCheckoutEventsForSessions,
  getActiveStripeDatabaseTarget,
  getDevelopmentAppOrigin,
  getStripeTestClient,
  isTestCheckoutConfigured,
  processVerifiedStripeEvent,
  type SavedTestCheckoutSession,
} from "../lib/stripe-test";

const router: IRouter = Router();

function parse<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid request. Check your entries and try again.");
  return result.data as T;
}

function checkPurchaseInventoryMigration(error: { code?: string; message: string } | null): void {
  if (error && ["PGRST202", "42883"].includes(error.code ?? "")) {
    throw new HttpError(
      503,
      "Inventory-aware simulated purchases are not active yet. Review and apply migration 016 in the selected Homi Supabase project.",
      "PURCHASE_INVENTORY_SETUP_REQUIRED",
    );
  }
  checkDb(error);
}

async function loadPurchases(req: Request, householdId: string) {
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const monthWindow = getHouseholdMonthWindow();
  const pageSize = 1000;
  const [proposals, allocations, orders, monthlyLimits, firstMonthlyOrders] = await Promise.all([
    auth.db.from("purchase_proposals").select("*")
      .eq("household_id", householdId).order("created_at", { ascending: false }).limit(100),
    auth.db.from("expense_allocations").select("*").eq("household_id", householdId),
    auth.db.from("mock_orders").select("*")
      .eq("household_id", householdId).order("created_at", { ascending: false }).limit(100),
    auth.db.from("homi_agent_limits").select("monthly_limit_cents")
      .eq("household_id", householdId).maybeSingle(),
    auth.db.from("mock_orders").select("household_id,total_cents,created_at")
      .eq("household_id", householdId)
      .gte("created_at", monthWindow.startsAt)
      .lt("created_at", monthWindow.endsAt)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(0, pageSize - 1),
  ]);
  checkDb(proposals.error);
  checkDb(allocations.error);
  checkDb(orders.error);
  checkDb(firstMonthlyOrders.error);

  let limitAvailable = true;
  let monthlyLimitCents: number | null = null;
  if (monthlyLimits.error) {
    if (["PGRST205", "42P01"].includes(monthlyLimits.error.code ?? "")) {
      limitAvailable = false;
    } else {
      checkDb(monthlyLimits.error);
    }
  } else if (monthlyLimits.data?.monthly_limit_cents != null) {
    monthlyLimitCents = Number(monthlyLimits.data.monthly_limit_cents);
  }

  const monthlyPurchaseRows = [...(firstMonthlyOrders.data ?? [])] as RecordedPurchase[];
  let monthlyPurchaseOffset = monthlyPurchaseRows.length;
  while (monthlyPurchaseRows.length >= pageSize) {
    const { data, error } = await auth.db.from("mock_orders")
      .select("household_id,total_cents,created_at")
      .eq("household_id", householdId)
      .gte("created_at", monthWindow.startsAt)
      .lt("created_at", monthWindow.endsAt)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(monthlyPurchaseOffset, monthlyPurchaseOffset + pageSize - 1);
    checkDb(error);
    const nextPage = (data ?? []) as RecordedPurchase[];
    monthlyPurchaseRows.push(...nextPage);
    monthlyPurchaseOffset += nextPage.length;
    if (nextPage.length < pageSize) break;
  }
  const monthlyBudget = summarizeMonthlyPurchaseRecords({
    householdId,
    records: monthlyPurchaseRows,
    window: monthWindow,
    monthlyLimitCents,
    limitAvailable,
  });
  const agentLines = await auth.db.from("homi_agent_proposal_lines")
    .select("purchase_proposal_id").eq("household_id", householdId);
  if (agentLines.error && !["PGRST205", "42P01"].includes(agentLines.error.code ?? "")) {
    checkDb(agentLines.error);
  }
  const agentProposalIds = new Set((agentLines.data ?? []).map((row: any) => row.purchase_proposal_id));
  const proposalRows = (proposals.data ?? []).filter((row) => !agentProposalIds.has(row.id));
  const allocationRows = (allocations.data ?? []).filter((row) => !agentProposalIds.has(row.proposal_id));
  const orderRows = (orders.data ?? []).filter((row) => !agentProposalIds.has(row.proposal_id));
  const proposalIds = proposalRows.map((row) => row.id);
  const contributionsQuery = auth.db.from("purchase_contributions").select(
    "id,proposal_id,user_id,amount_cents,currency_code,status,created_at,updated_at",
  );
  const contributionResult = proposalIds.length
    ? await contributionsQuery.in("proposal_id", proposalIds).order("created_at", { ascending: false })
    : await contributionsQuery.limit(0);
  const contributionsEnabled = !contributionResult.error;
  if (
    contributionResult.error
    && !["PGRST205", "42P01"].includes(contributionResult.error.code ?? "")
  ) {
    checkDb(contributionResult.error);
  }

  const byProposal = new Map<string, Array<{
    userId: string; displayName: string; amountCents: number;
  }>>();
  for (const row of allocationRows) {
    const list = byProposal.get(row.proposal_id) ?? [];
    list.push({
      userId: row.user_id,
      displayName: row.display_name,
      amountCents: Number(row.amount_cents),
    });
    byProposal.set(row.proposal_id, list);
  }
  const proposalById = new Map(proposalRows.map((row) => [row.id, row]));
  const contributionsByProposal = new Map<string, Array<{
    id: string;
    proposalId: string;
    userId: string;
    displayName: string;
    amountCents: number;
    currencyCode: "CAD";
    status: "pending_test" | "paid_test" | "failed_test" | "cancelled_test";
    createdAt: string;
    updatedAt: string;
  }>>();
  const allocationNames = new Map<string, string>();
  const latestContributionKeys = new Set<string>();
  for (const allocation of allocationRows) {
    allocationNames.set(`${allocation.proposal_id}:${allocation.user_id}`, allocation.display_name);
  }
  for (const row of contributionResult.data ?? []) {
    const contributionKey = `${row.proposal_id}:${row.user_id}`;
    if (latestContributionKeys.has(contributionKey)) continue;
    latestContributionKeys.add(contributionKey);
    const displayName = allocationNames.get(`${row.proposal_id}:${row.user_id}`);
    if (!displayName) {
      throw new HttpError(502, "A saved test contribution no longer matches its household allocation.", "CONTRIBUTION_INTEGRITY_ERROR");
    }
    const list = contributionsByProposal.get(row.proposal_id) ?? [];
    list.push({
      id: row.id,
      proposalId: row.proposal_id,
      userId: row.user_id,
      displayName,
      amountCents: Number(row.amount_cents),
      currencyCode: "CAD",
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
    contributionsByProposal.set(row.proposal_id, list);
  }
  for (const row of proposalRows) {
    if (row.status === "approved" || row.status === "recorded_simulated") {
      try {
        assertExactEqualSplit(Number(row.estimated_total_cents), byProposal.get(row.id) ?? []);
      } catch {
        throw new HttpError(502, "The saved household cost split is inconsistent. No purchase was made.", "SPLIT_INTEGRITY_ERROR");
      }
    }
  }
  const proposalDto = (row: any) => ({
    id: row.id,
    householdId: row.household_id,
    itemName: row.item_name,
    productTitle: row.product_title,
    retailer: row.retailer,
    productUrl: row.product_url,
    listedPrice: row.listed_price,
    currencyCode: row.currency_code,
    estimatedTotalCents: Number(row.estimated_total_cents),
    estimateBasis: row.estimate_basis,
    packageCount: Number(row.package_count ?? 1),
    unitsPerPackage: Number(row.units_per_package ?? defaultUnitsPerPackage(row.item_name)),
    inventoryUnit: row.inventory_unit ?? "units",
    status: row.status,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    decisionAt: row.decision_at,
    decisionByName: row.decision_by_name,
    allocations: byProposal.get(row.id) ?? [],
    contributions: contributionsByProposal.get(row.id) ?? [],
  });

  const history = orderRows.flatMap((order: any) => {
    const proposal = proposalById.get(order.proposal_id);
    if (!proposal) return [];
    return [{
      id: order.id,
      proposalId: order.proposal_id,
      receiptCode: order.receipt_code,
      itemName: proposal.item_name,
      productTitle: proposal.product_title,
      retailer: proposal.retailer,
      productUrl: proposal.product_url,
      totalCents: Number(order.total_cents),
      inventoryUnitsAdded: Number(order.inventory_units_added ?? 0),
      inventoryUnit: order.inventory_unit ?? null,
      createdAt: order.created_at,
      status: order.status,
      allocations: byProposal.get(order.proposal_id) ?? [],
    }];
  });

  return ListPurchasesResponse.parse({
    proposals: proposalRows.map(proposalDto),
    history,
    contributionsEnabled,
    testCheckoutReady: contributionsEnabled && isTestCheckoutConfigured(),
    monthlyBudget,
  });
}

router.get("/households/:householdId/purchases", async (req, res): Promise<void> => {
  const { householdId } = parse(ListPurchasesParams, req.params);
  res.json(await loadPurchases(req, householdId));
});

router.post("/households/:householdId/purchase-proposals", async (req, res): Promise<void> => {
  const { householdId } = parse(CreatePurchaseProposalParams, req.params);
  const body = parse(CreatePurchaseProposalBody, req.body);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);

  const { data: item, error: itemError } = await auth.db.from("inventory_items")
    .select("id,name,unit").eq("id", body.itemId).eq("household_id", householdId).maybeSingle();
  checkDb(itemError);
  if (!item) throw new HttpError(404, "This inventory item is not available in the household.");
  const packageCount = body.packageCount ?? 1;
  const unitsPerPackage = body.unitsPerPackage ?? defaultUnitsPerPackage(item.name);
  const packageValidationError = validatePurchasePackageTerms({
    itemName: item.name,
    totalCents: body.estimatedTotalCents,
    packageCount,
    unitsPerPackage,
  });
  if (packageValidationError) throw new HttpError(400, packageValidationError);
  if (body.estimateBasis === "listing_price") {
    const listedPackagePrice = parseCadPriceCents(body.listedPrice);
    if (
      listedPackagePrice === null
      || body.currencyCode !== "CAD"
      || calculatePackageTotalCents(listedPackagePrice, packageCount) !== body.estimatedTotalCents
    ) {
      throw new HttpError(
        400,
        "The listed CAD price must match the estimated total for the selected package count.",
      );
    }
  }

  let productUrl: URL;
  try {
    productUrl = new URL(body.productUrl);
  } catch {
    throw new HttpError(400, "Use a valid HTTPS product link.");
  }
  if (productUrl.protocol !== "https:" || productUrl.username || productUrl.password) {
    throw new HttpError(400, "Use a valid HTTPS product link.");
  }
  if (body.estimateBasis === "listing_price" &&
    (body.currencyCode !== "CAD" || !body.listedPrice)) {
    throw new HttpError(400, "Only an explicitly CAD provider listing can be used as the listing-based estimate. Enter a household CAD estimate instead.");
  }

  const { data, error } = await auth.db.rpc("homi_create_purchase_proposal", {
    p_household_id: householdId,
    p_item_id: item.id,
    p_product_title: body.productTitle.trim(),
    p_retailer: body.retailer.trim(),
    p_product_url: productUrl.toString(),
    p_listed_price: body.listedPrice ?? null,
    p_currency_code: body.currencyCode ?? null,
    p_estimated_total_cents: body.estimatedTotalCents,
    p_estimate_basis: body.estimateBasis,
    p_package_count: packageCount,
    p_units_per_package: unitsPerPackage,
    p_idempotency_key: body.idempotencyKey,
  });
  checkPurchaseInventoryMigration(error);
  const proposal = data as any;
  res.status(201).json(CreatePurchaseProposalResponse.parse({
    id: proposal.id,
    householdId: proposal.household_id,
    itemName: proposal.item_name,
    productTitle: proposal.product_title,
    retailer: proposal.retailer,
    productUrl: proposal.product_url,
    listedPrice: proposal.listed_price,
    currencyCode: proposal.currency_code,
    estimatedTotalCents: Number(proposal.estimated_total_cents),
    estimateBasis: proposal.estimate_basis,
    packageCount: Number(proposal.package_count),
    unitsPerPackage: Number(proposal.units_per_package),
    inventoryUnit: proposal.inventory_unit,
    status: proposal.status,
    createdByName: proposal.created_by_name,
    createdAt: proposal.created_at,
    decisionAt: proposal.decision_at,
    decisionByName: proposal.decision_by_name,
    allocations: [],
    contributions: [],
  }));
});

router.post("/households/:householdId/purchase-proposals/:proposalId/decision", async (req, res): Promise<void> => {
  const { householdId, proposalId } = parse(DecidePurchaseProposalParams, req.params);
  const { decision } = parse(DecidePurchaseProposalBody, req.body);
  const auth = await authenticate(req);
  await requireMember(auth, householdId, true);
  const { error } = await auth.db.rpc("homi_decide_purchase_proposal", {
    p_household_id: householdId,
    p_proposal_id: proposalId,
    p_decision: decision,
  });
  checkDb(error);
  const purchases = await loadPurchases(req, householdId);
  const proposal = purchases.proposals.find((entry) => entry.id === proposalId);
  if (!proposal) throw new HttpError(404, "Purchase proposal not found.");
  res.json(DecidePurchaseProposalResponse.parse(proposal));
});

router.post("/households/:householdId/purchase-proposals/:proposalId/record-simulated", async (req, res): Promise<void> => {
  const { householdId, proposalId } = parse(RecordSimulatedPurchaseParams, req.params);
  const body = parse(RecordSimulatedPurchaseBody, req.body);
  const auth = await authenticate(req);
  await requireMember(auth, householdId, true);
  await requirePaidPurchaseContributions(auth, householdId, [proposalId]);
  const { error } = await auth.db.rpc("homi_record_simulated_purchase_and_update_inventory", {
    p_household_id: householdId,
    p_proposal_id: proposalId,
    p_idempotency_key: body.idempotencyKey,
  });
  checkPurchaseInventoryMigration(error);
  const purchases = await loadPurchases(req, householdId);
  const purchase = purchases.history.find((entry) => entry.proposalId === proposalId);
  if (!purchase) throw new HttpError(404, "Simulated purchase record not found.");
  res.status(201).json(RecordSimulatedPurchaseResponse.parse(purchase));
});

router.post("/households/:householdId/purchase-proposals/:proposalId/contribution-checkout", async (req, res): Promise<void> => {
  const params = parse(StartPurchaseContributionParams, req.params);
  const body = parse(StartPurchaseContributionBody, req.body);
  const auth = await authenticate(req);
  await requireMember(auth, params.householdId);
  if (!isTestCheckoutConfigured()) {
    throw new HttpError(
      503,
      "Stripe Test Mode contributions are not configured in this development environment.",
      "TEST_CHECKOUT_SETUP_REQUIRED",
    );
  }

  const { data, error } = await auth.db.rpc("homi_start_purchase_contribution", {
    p_household_id: params.householdId,
    p_proposal_id: params.proposalId,
    p_idempotency_key: body.idempotencyKey,
  });
  checkDb(error);
  const attempt = data as any;
  const existingCheckoutUrl = attempt.status === "pending_test"
    ? attempt.checkout_url ?? null
    : null;
  const responseFor = (row: any, checkoutUrl: string | null) => StartPurchaseContributionResponse.parse({
    id: row.id,
    proposalId: row.proposal_id,
    amountCents: Number(row.amount_cents),
    currencyCode: row.currency_code,
    status: row.status,
    checkoutUrl,
  });

  if (attempt.status !== "pending_test" || existingCheckoutUrl) {
    res.json(responseFor(attempt, existingCheckoutUrl));
    return;
  }

  const stripe = getStripeTestClient();
  const origin = getDevelopmentAppOrigin(req);
  const successUrl = new URL("/purchases", origin);
  successUrl.searchParams.set("contribution", "success");
  successUrl.searchParams.set("proposal_id", params.proposalId);
  // Stripe replaces this exact placeholder after Checkout succeeds. Keep the
  // braces literal rather than URL-encoding them through URLSearchParams.
  const successUrlWithSession = `${successUrl.toString()}&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = new URL("/purchases", origin);
  cancelUrl.searchParams.set("contribution", "cancel");
  cancelUrl.searchParams.set("proposal_id", params.proposalId);

  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "cad",
          unit_amount: Number(attempt.amount_cents),
          product_data: {
            name: "Homi roommate contribution",
            description: "Test Mode only. Does not fund or complete a purchase.",
          },
        },
      }],
      success_url: successUrlWithSession,
      cancel_url: cancelUrl.toString(),
      client_reference_id: attempt.id,
      metadata: {
        homi_contribution_id: attempt.id,
        homi_proposal_id: params.proposalId,
        homi_household_id: params.householdId,
        homi_user_id: auth.userId,
        homi_database_target: getActiveStripeDatabaseTarget(),
      },
    }, { idempotencyKey: `homi-contribution-${attempt.id}` });
  } catch (stripeError) {
    req.log.error({
      attemptId: attempt.id,
      errorType: stripeError instanceof Error ? stripeError.name : "Error",
    }, "Stripe test Checkout session creation failed.");
    throw new HttpError(502, "Stripe could not create a test Checkout session. Your contribution is still unpaid.");
  }

  if (
    session.livemode !== false
    || !session.id.startsWith("cs_test_")
    || !session.url
    || !session.url.startsWith("https://checkout.stripe.com/")
    || session.mode !== "payment"
    || session.amount_total !== Number(attempt.amount_cents)
    || session.currency !== "cad"
  ) {
    req.log.error({ attemptId: attempt.id }, "Stripe returned a Checkout session outside Homi's test-only contract.");
    throw new HttpError(502, "Stripe did not return a matching test-only CAD Checkout session.");
  }

  const { data: attached, error: attachError } = await createServiceSupabaseClient()
    .rpc("homi_attach_purchase_contribution_checkout", {
    p_household_id: params.householdId,
    p_contribution_id: attempt.id,
    p_user_id: auth.userId,
    p_session_id: session.id,
    p_checkout_url: session.url,
  });
  checkDb(attachError);
  res.json(responseFor(attached, (attached as any)?.checkout_url ?? session.url));
});

const confirmationMigrationError = () => new HttpError(
  503,
  "Automatic Test Mode confirmation needs the reviewed Homi database update.",
  "CHECKOUT_CONFIRMATION_SETUP_REQUIRED",
);

async function loadSavedCheckoutSessions(
  serviceDb: ReturnType<typeof createServiceSupabaseClient>,
  householdId: string,
  userId: string,
  sessionId: string | null,
  limit = 20,
): Promise<SavedTestCheckoutSession[]> {
  const { data, error } = await serviceDb.rpc("homi_list_user_test_checkout_sessions", {
    p_household_id: householdId,
    p_user_id: userId,
    p_session_id: sessionId,
    p_limit: limit,
  });
  if (error && ["PGRST202", "42883"].includes(error.code ?? "")) {
    throw confirmationMigrationError();
  }
  checkDb(error);
  return Array.isArray(data) ? data as SavedTestCheckoutSession[] : [];
}

function eventSessionId(event: { data: { object: unknown } }): string | null {
  const value = event.data.object as { id?: unknown } | null;
  return value && typeof value.id === "string" ? value.id : null;
}

function shouldReconcileSession(
  session: { payment_status: string | null; status: string | null },
): boolean {
  return session.payment_status === "paid"
    || session.status === "complete"
    || session.status === "expired";
}

router.post(
  "/households/:householdId/purchase-proposals/:proposalId/contribution-checkout/confirm",
  async (req, res): Promise<void> => {
    const params = parse(ConfirmPurchaseContributionParams, req.params);
    const body = parse(ConfirmPurchaseContributionBody, req.body);
    const auth = await authenticate(req);
    await requireMember(auth, params.householdId);
    if (!isTestCheckoutConfigured()) {
      throw new HttpError(503, "Test Mode confirmation is not configured in this Development preview.", "TEST_CHECKOUT_SETUP_REQUIRED");
    }

    const target = getActiveStripeDatabaseTarget();
    const serviceDb = createServiceSupabaseClient(target);
    const [saved] = await loadSavedCheckoutSessions(
      serviceDb,
      params.householdId,
      auth.userId,
      body.sessionId,
      1,
    );
    if (!saved || saved.proposal_id !== params.proposalId) {
      throw new HttpError(404, "This Checkout Session is not saved for your household account.");
    }

    if (saved.contribution_status !== "pending_test") {
      res.json(ConfirmPurchaseContributionResponse.parse({
        contributionId: saved.contribution_id,
        status: saved.contribution_status,
        paymentConfirmed: saved.contribution_status === "paid_test",
        duplicate: true,
      }));
      return;
    }

    const stripe = getStripeTestClient();
    let session;
    try {
      session = await stripe.checkout.sessions.retrieve(body.sessionId);
    } catch (error) {
      req.log.warn(
        { errorType: error instanceof Error ? error.name : "Error" },
        "A returned Test Mode Checkout Session could not be retrieved.",
      );
      throw new HttpError(503, "Stripe could not verify this test checkout. Refresh Purchases to retry.");
    }
    if (!checkoutSessionMatchesSavedContribution(session, saved, target)) {
      throw new HttpError(400, "Stripe returned a session that does not match your saved CAD contribution.");
    }
    if (!shouldReconcileSession(session)) {
      res.json(ConfirmPurchaseContributionResponse.parse({
        contributionId: saved.contribution_id,
        status: saved.contribution_status,
        paymentConfirmed: false,
        duplicate: false,
      }));
      return;
    }

    let events: Awaited<ReturnType<typeof findLatestCheckoutEventsForSessions>>;
    try {
      events = await findLatestCheckoutEventsForSessions(stripe, [session.id], session.created);
    } catch (error) {
      req.log.warn(
        { errorType: error instanceof Error ? error.name : "Error" },
        "The Stripe completion event could not be retrieved for a returned Checkout Session.",
      );
      throw new HttpError(503, "Stripe could not confirm the saved test checkout yet. Refresh Purchases to retry.");
    }
    const event = events.get(session.id);
    if (!event || eventSessionId(event) !== session.id) {
      res.json(ConfirmPurchaseContributionResponse.parse({
        contributionId: saved.contribution_id,
        status: saved.contribution_status,
        paymentConfirmed: false,
        duplicate: false,
      }));
      return;
    }
    const result = await processVerifiedStripeEvent(event, serviceDb);
    const status = result.status ?? saved.contribution_status;
    res.json(ConfirmPurchaseContributionResponse.parse({
      contributionId: saved.contribution_id,
      status,
      paymentConfirmed: status === "paid_test",
      duplicate: result.duplicate,
    }));
  },
);

router.post(
  "/households/:householdId/purchase-contributions/reconcile",
  async (req, res): Promise<void> => {
    const { householdId } = parse(ReconcilePendingPurchaseContributionsParams, req.params);
    const auth = await authenticate(req);
    await requireMember(auth, householdId);
    if (!isTestCheckoutConfigured()) {
      throw new HttpError(503, "Test Mode confirmation is not configured in this Development preview.", "TEST_CHECKOUT_SETUP_REQUIRED");
    }

    const target = getActiveStripeDatabaseTarget();
    const serviceDb = createServiceSupabaseClient(target);
    const savedSessions = await loadSavedCheckoutSessions(
      serviceDb,
      householdId,
      auth.userId,
      null,
      20,
    );
    if (savedSessions.length === 0) {
      res.json(ReconcilePendingPurchaseContributionsResponse.parse({
        checkedCount: 0,
        updatedCount: 0,
        unavailableCount: 0,
      }));
      return;
    }

    const stripe = getStripeTestClient();
    const retrieved = await Promise.all(savedSessions.map(async (saved) => {
      try {
        const session = await stripe.checkout.sessions.retrieve(saved.stripe_checkout_session_id);
        if (!checkoutSessionMatchesSavedContribution(session, saved, target)) {
          req.log.warn(
            { householdId },
            "A pending Test Mode session did not match its saved contribution.",
          );
          return { saved, session: null, ready: false, unavailable: true };
        }
        return { saved, session, ready: shouldReconcileSession(session), unavailable: false };
      } catch (error) {
        req.log.warn(
          { householdId, errorType: error instanceof Error ? error.name : "Error" },
          "A pending Test Mode session could not be retrieved.",
        );
        return { saved, session: null, ready: false, unavailable: true };
      }
    }));
    const candidates = retrieved.filter(
      (entry): entry is { saved: SavedTestCheckoutSession; session: NonNullable<typeof entry.session>; ready: true; unavailable: false } =>
        entry.session !== null && entry.ready,
    );
    const unavailableCount = retrieved.filter((entry) => entry.unavailable).length;
    if (candidates.length === 0) {
      res.json(ReconcilePendingPurchaseContributionsResponse.parse({
        checkedCount: savedSessions.length,
        updatedCount: 0,
        unavailableCount,
      }));
      return;
    }

    let events: Awaited<ReturnType<typeof findLatestCheckoutEventsForSessions>>;
    try {
      events = await findLatestCheckoutEventsForSessions(
        stripe,
        candidates.map(({ session }) => session.id),
        Math.min(...candidates.map(({ session }) => session.created)),
      );
    } catch (error) {
      req.log.warn(
        { householdId, errorType: error instanceof Error ? error.name : "Error" },
        "Pending Stripe Checkout events could not be retrieved.",
      );
      throw new HttpError(503, "Stripe could not check pending test payments. Reopen Purchases to retry.");
    }
    let updatedCount = 0;
    for (const { saved, session } of candidates) {
      const event = events.get(session.id);
      if (!event || eventSessionId(event) !== session.id) continue;
      const result = await processVerifiedStripeEvent(event, serviceDb);
      if (result.status && result.status !== saved.contribution_status) updatedCount += 1;
    }
    res.json(ReconcilePendingPurchaseContributionsResponse.parse({
      checkedCount: savedSessions.length,
      updatedCount,
      unavailableCount,
    }));
  },
);

export default router;
