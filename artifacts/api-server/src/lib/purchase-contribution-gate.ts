import { checkDb, HttpError, type AuthContext } from "./supabase";

const contributionGateError =
  "Every household contribution must be paid in Test Mode before recording a simulated purchase.";

export function hasAllPurchaseContributions(
  totalCents: number,
  allocations: Array<{ userId: string; amountCents: number }>,
  contributions: Array<{ userId: string; amountCents: number; currencyCode: string; status: string }>,
): boolean {
  if (
    !Number.isSafeInteger(totalCents)
    || totalCents < 1
    || allocations.length < 1
    || allocations.length > 5
    || allocations.some((share) => !Number.isSafeInteger(share.amountCents) || share.amountCents < 0)
    || new Set(allocations.map((share) => share.userId)).size !== allocations.length
    || allocations.reduce((sum, share) => sum + share.amountCents, 0) !== totalCents
  ) {
    return false;
  }

  return allocations.every((share) => share.amountCents === 0 || contributions.some((contribution) =>
    contribution.userId === share.userId
      && contribution.amountCents === share.amountCents
      && contribution.currencyCode === "CAD"
      && contribution.status === "paid_test"
  ));
}

export async function requirePaidPurchaseContributions(
  auth: AuthContext,
  householdId: string,
  proposalIds: string[],
): Promise<void> {
  const ids = [...new Set(proposalIds)];
  if (ids.length === 0 || ids.length > 100) {
    throw new HttpError(409, "No approved purchase items are available to record.");
  }

  const [proposalsResult, allocationsResult] = await Promise.all([
    auth.db.from("purchase_proposals")
      .select("id,household_id,estimated_total_cents,status")
      .eq("household_id", householdId)
      .in("id", ids),
    auth.db.from("expense_allocations")
      .select("proposal_id,user_id,amount_cents")
      .eq("household_id", householdId)
      .in("proposal_id", ids),
  ]);
  checkDb(proposalsResult.error);
  checkDb(allocationsResult.error);

  const proposals = new Map((proposalsResult.data ?? []).map((proposal: any) => [proposal.id, proposal]));
  const allocations = new Map<string, Array<{ userId: string; amountCents: number }>>();
  for (const allocation of allocationsResult.data ?? []) {
    const rows = allocations.get(allocation.proposal_id) ?? [];
    rows.push({ userId: allocation.user_id, amountCents: Number(allocation.amount_cents) });
    allocations.set(allocation.proposal_id, rows);
  }
  const approvalRequiredIds: string[] = [];
  for (const proposalId of ids) {
    const proposal = proposals.get(proposalId);
    if (!proposal || proposal.household_id !== householdId) {
      throw new HttpError(404, "This purchase proposal is not available in the selected household.");
    }
    // Existing rows remain idempotent on retry. The database RPC still decides
    // whether a receipt already exists and rejects an unrecorded non-approved row.
    if (proposal.status === "recorded_simulated") continue;
    if (proposal.status !== "approved") {
      throw new HttpError(409, "Only approved proposals can be recorded as simulated purchases.");
    }
    approvalRequiredIds.push(proposalId);
    if (!hasValidSplit(Number(proposal.estimated_total_cents), allocations.get(proposalId) ?? [])) {
      throw new HttpError(409, "The household contribution split is incomplete; no simulated purchase was recorded.");
    }
  }
  if (approvalRequiredIds.length === 0) return;

  const { data: contributionRows, error: contributionError } = await auth.db.from("purchase_contributions")
    .select("proposal_id,user_id,amount_cents,currency_code,status")
    .in("proposal_id", approvalRequiredIds);
  checkDb(contributionError);

  const contributions = new Map<string, Array<{
    userId: string; amountCents: number; currencyCode: string; status: string;
  }>>();
  for (const contribution of contributionRows ?? []) {
    const rows = contributions.get(contribution.proposal_id) ?? [];
    rows.push({
      userId: contribution.user_id,
      amountCents: Number(contribution.amount_cents),
      currencyCode: contribution.currency_code,
      status: contribution.status,
    });
    contributions.set(contribution.proposal_id, rows);
  }

  for (const proposalId of approvalRequiredIds) {
    const proposal = proposals.get(proposalId)!;
    if (!hasAllPurchaseContributions(
      Number(proposal.estimated_total_cents),
      allocations.get(proposalId) ?? [],
      contributions.get(proposalId) ?? [],
    )) {
      throw new HttpError(409, contributionGateError, "PURCHASE_CONTRIBUTIONS_REQUIRED");
    }
  }
}

function hasValidSplit(
  totalCents: number,
  allocations: Array<{ userId: string; amountCents: number }>,
): boolean {
  return Number.isSafeInteger(totalCents)
    && totalCents > 0
    && allocations.length > 0
    && allocations.length <= 5
    && allocations.every((share) => Number.isSafeInteger(share.amountCents) && share.amountCents >= 0)
    && new Set(allocations.map((share) => share.userId)).size === allocations.length
    && allocations.reduce((sum, share) => sum + share.amountCents, 0) === totalCents;
}
