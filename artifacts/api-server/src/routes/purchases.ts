import { Router, type IRouter, type Request } from "express";
import {
  CreatePurchaseProposalBody,
  CreatePurchaseProposalParams,
  CreatePurchaseProposalResponse,
  DecidePurchaseProposalBody,
  DecidePurchaseProposalParams,
  DecidePurchaseProposalResponse,
  ListPurchasesParams,
  ListPurchasesResponse,
  RecordSimulatedPurchaseBody,
  RecordSimulatedPurchaseParams,
  RecordSimulatedPurchaseResponse,
} from "@workspace/api-zod";
import { authenticate, checkDb, HttpError, requireMember } from "../lib/supabase";
import { assertExactEqualSplit } from "../lib/expense-splits";

const router: IRouter = Router();

function parse<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid request. Check your entries and try again.");
  return result.data as T;
}

async function loadPurchases(req: Request, householdId: string) {
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const [proposals, allocations, orders] = await Promise.all([
    auth.db.from("purchase_proposals").select("*")
      .eq("household_id", householdId).order("created_at", { ascending: false }).limit(100),
    auth.db.from("expense_allocations").select("*").eq("household_id", householdId),
    auth.db.from("mock_orders").select("*")
      .eq("household_id", householdId).order("created_at", { ascending: false }).limit(100),
  ]);
  checkDb(proposals.error);
  checkDb(allocations.error);
  checkDb(orders.error);

  const byProposal = new Map<string, Array<{
    userId: string; displayName: string; amountCents: number;
  }>>();
  for (const row of allocations.data ?? []) {
    const list = byProposal.get(row.proposal_id) ?? [];
    list.push({
      userId: row.user_id,
      displayName: row.display_name,
      amountCents: Number(row.amount_cents),
    });
    byProposal.set(row.proposal_id, list);
  }
  const proposalRows = proposals.data ?? [];
  const proposalById = new Map(proposalRows.map((row) => [row.id, row]));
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
    status: row.status,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    decisionAt: row.decision_at,
    decisionByName: row.decision_by_name,
    allocations: byProposal.get(row.id) ?? [],
  });

  const history = (orders.data ?? []).flatMap((order: any) => {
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
      createdAt: order.created_at,
      status: order.status,
      allocations: byProposal.get(order.proposal_id) ?? [],
    }];
  });

  return ListPurchasesResponse.parse({
    proposals: proposalRows.map(proposalDto),
    history,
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
    .select("id,name").eq("id", body.itemId).eq("household_id", householdId).maybeSingle();
  checkDb(itemError);
  if (!item) throw new HttpError(404, "This inventory item is not available in the household.");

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
    p_idempotency_key: body.idempotencyKey,
  });
  checkDb(error);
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
    status: proposal.status,
    createdByName: proposal.created_by_name,
    createdAt: proposal.created_at,
    decisionAt: proposal.decision_at,
    decisionByName: proposal.decision_by_name,
    allocations: [],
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
  const { error } = await auth.db.rpc("homi_record_simulated_purchase", {
    p_household_id: householdId,
    p_proposal_id: proposalId,
    p_idempotency_key: body.idempotencyKey,
  });
  checkDb(error);
  const purchases = await loadPurchases(req, householdId);
  const purchase = purchases.history.find((entry) => entry.proposalId === proposalId);
  if (!purchase) throw new HttpError(404, "Simulated purchase record not found.");
  res.status(201).json(RecordSimulatedPurchaseResponse.parse(purchase));
});

export default router;
