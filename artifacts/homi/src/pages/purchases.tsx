import { useEffect, useRef } from 'react';
import { ExternalLink, History, ReceiptText, ShieldCheck } from 'lucide-react';
import {
  getListPurchasesQueryKey,
  getListInventoryQueryKey,
  getGetSummaryQueryKey,
  getListActivityQueryKey,
  useConfirmPurchaseContribution,
  useDecidePurchaseProposal,
  useListPurchases,
  useReconcilePendingPurchaseContributions,
  useRecordSimulatedPurchase,
  useStartPurchaseContribution,
  getGetPurchasingAgentOverviewQueryKey,
  useGetPurchasingAgentOverview,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useHousehold } from '@/lib/household';
import { useAuth } from '@/lib/auth';
import { usePageMeta, errMsg } from '@/lib/util';
import { Button } from '@/components/ui/button';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { useToast } from '@/hooks/use-toast';
import { playSound } from '@/lib/sound-effects';
import { CrossmintCheckoutPanel } from '@/components/crossmint-checkout-panel';
import { LocalMockCheckoutDemo } from '@/components/local-mock-checkout-demo';
import { getApprovedPurchaseForLocalDemo } from '@/lib/approved-purchase-local-demo';
import { getContributionReadiness } from '@/lib/purchase-contribution-readiness';

const cad = (cents: number) => new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD',
}).format(cents / 100);
const dateForPurchase = (value: string) => new Intl.DateTimeFormat('en-CA', {
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(value));

const proposalState: Record<string, string> = {
  awaiting_approval: 'Awaiting admin approval',
  approved: 'Approved · ready for simulation',
  rejected: 'Rejected',
  recorded_simulated: 'Recorded as simulated',
};

function clearContributionReturnParams() {
  const params = new URLSearchParams(window.location.search);
  params.delete('contribution');
  params.delete('proposal_id');
  params.delete('session_id');
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  );
}

export default function Purchases() {
  usePageMeta('Purchases', 'Review household purchase proposals and simulated purchase history.');
  const { current } = useHousehold();
  const { session } = useAuth();
  const userId = session?.user.id;
  const householdId = current?.id ?? '';
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const returnAttempt = useRef<string | null>(null);
  const reconcileAttempt = useRef<string | null>(null);
  const purchases = useListPurchases(householdId, {
    query: {
      enabled: !!householdId,
      queryKey: getListPurchasesQueryKey(householdId),
      refetchInterval: 20000,
      refetchOnWindowFocus: true,
    },
  });
  const agentOverview = useGetPurchasingAgentOverview(householdId, {
    query: {
      enabled: !!householdId,
      queryKey: getGetPurchasingAgentOverviewQueryKey(householdId),
      refetchOnWindowFocus: true,
    },
  });
  const decision = useDecidePurchaseProposal({
    mutation: {
      onSuccess: async (_result, variables) => {
        await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
        const approved = variables.data.decision === 'approve';
        if (approved) {
          playSound('approval', userId ?? null, { eventKey: `proposal-approval:${householdId}:${variables.proposalId}` });
        }
        toast({
          title: approved ? 'Proposal approved' : 'Proposal rejected',
          description: approved ? 'The household admin authorized this proposal.' : 'No purchase was recorded.',
          variant: 'success',
        });
      },
      onError: (error) => {
        playSound('error', userId ?? null, { eventKey: `purchase-decision-error:${householdId}` });
        toast({ title: 'Could not update proposal', description: errMsg(error), variant: 'destructive' });
      },
    },
  });
  const record = useRecordSimulatedPurchase({
    mutation: {
      onSuccess: async (result, variables) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) }),
          queryClient.invalidateQueries({ queryKey: getListInventoryQueryKey(householdId) }),
          queryClient.invalidateQueries({ queryKey: getGetSummaryQueryKey(householdId) }),
          queryClient.invalidateQueries({ queryKey: getListActivityQueryKey(householdId) }),
        ]);
        playSound('simulated-purchase', userId ?? null, {
          eventKey: `simulated-purchase:${householdId}:${variables.proposalId}`,
        });
        toast({
          title: 'Simulated purchase recorded',
          description: result.inventoryUnitsAdded > 0 && result.inventoryUnit
            ? `Inventory adjustment recorded once: +${result.inventoryUnitsAdded} ${result.inventoryUnit}. No retailer order or real payment was made.`
            : 'The simulated purchase was recorded, but no inventory adjustment was saved.',
          variant: 'success',
        });
      },
      onError: (error) => {
        playSound('error', userId ?? null, { eventKey: `purchase-simulation-error:${householdId}` });
        toast({ title: 'Could not record simulation', description: errMsg(error), variant: 'destructive' });
      },
    },
  });
  const contribution = useStartPurchaseContribution({
    mutation: {
      onSuccess: async (result) => {
        void queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
        if (result.checkoutUrl) {
          window.location.assign(result.checkoutUrl);
          return;
        }
        const title = result.status === 'paid_test'
          ? 'Already paid in Test Mode'
          : result.status === 'failed_test'
            ? 'The last test payment failed'
            : result.status === 'cancelled_test'
              ? 'The last test checkout expired'
              : 'No checkout link was returned';
        toast({ title, description: 'No real money or purchase is involved.' });
      },
      onError: (error) => toast({ title: 'Could not start test checkout', description: errMsg(error), variant: 'destructive' }),
    },
  });

  const confirmContribution = useConfirmPurchaseContribution();
  const reconcileContributions = useReconcilePendingPurchaseContributions();

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get('agent_order_id');
    if (!orderId || !agentOverview.data) return;
    window.requestAnimationFrame(() => {
      document.getElementById(`agent-expense-${orderId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, [agentOverview.data]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnState = params.get('contribution');
    const proposalId = params.get('proposal_id');
    const sessionId = params.get('session_id');
    if (!householdId || !userId) return;

    if (returnState === 'cancel') {
      toast({
        title: 'Test checkout cancelled',
        description: 'No purchase was completed. Contribution status is not changed by the redirect.',
      });
      clearContributionReturnParams();
      return;
    }

    if (returnState === 'success' && sessionId && proposalId) {
      const attemptKey = `${userId}:${householdId}:${sessionId}`;
      if (returnAttempt.current === attemptKey) return;
      returnAttempt.current = attemptKey;
      confirmContribution.mutate(
        { householdId, proposalId, data: { sessionId } },
        {
          onSuccess: async (result) => {
            await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
            toast({
              title: result.status === 'paid_test'
                ? 'Paid · Test Mode'
                : result.status === 'failed_test'
                  ? 'Test payment failed'
                  : result.status === 'cancelled_test'
                    ? 'Test checkout expired'
                    : 'Payment confirmation pending',
              description: result.status === 'paid_test'
                ? 'Stripe confirmed your sandbox contribution. No real money or purchase is involved.'
                : 'Homi will check the saved test checkout again when you reopen Purchases.',
            });
            clearContributionReturnParams();
          },
          onError: (error) => {
            toast({
              title: 'Could not confirm the test payment yet',
              description: `${errMsg(error)} Refresh Purchases to retry safely.`,
              variant: 'destructive',
            });
          },
        },
      );
      return;
    }
    if (!purchases.data?.testCheckoutReady) return;

    if (returnState === 'success') {
      toast({
        title: 'Checking your Test Mode contribution',
        description: 'Homi will verify saved pending checkouts with Stripe.',
      });
      clearContributionReturnParams();
    }

    const reconcileKey = `${userId}:${householdId}`;
    if (reconcileAttempt.current === reconcileKey) return;
    reconcileAttempt.current = reconcileKey;
    reconcileContributions.mutate(
      { householdId },
      {
        onSuccess: async (result) => {
          if (result.updatedCount > 0) {
            await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
            toast({
              title: 'Test payment status updated',
              description: 'Stripe confirmed a saved sandbox checkout. No real money or purchase is involved.',
            });
          } else if (result.unavailableCount > 0) {
            toast({
              title: 'Some pending test payments could not be checked',
              description: 'Homi left those contributions unchanged. Reopen Purchases to retry.',
              variant: 'destructive',
            });
          }
        },
        onError: (error) => toast({
          title: 'Could not check pending test payments',
          description: errMsg(error),
          variant: 'destructive',
        }),
      },
    );
  }, [
    householdId,
    userId,
    purchases.data?.testCheckoutReady,
    confirmContribution.mutate,
    reconcileContributions.mutate,
    queryClient,
    toast,
  ]);

  const isAdmin = current?.role === 'admin';
  return (
    <div className="max-w-5xl">
      <PageHead eyebrow="Decisions and estimates" title="Purchases" description="Review household requests and clearly labeled purchase simulations." />
      <div className="mb-7 flex items-start gap-3 rounded-2xl border border-border bg-secondary/50 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <p>
          Homi records proposals and simulated purchases. An admin can record the simulation only after each
          positive household share is confirmed in Stripe Test Mode. These are sandbox-only contributions: they
          are not real payments, do not fund an actual retailer order, and do not change inventory by themselves.
          The simulation then adds the proposal’s saved package quantity to household inventory once.
        </p>
      </div>
      {purchases.data && !purchases.data.contributionsEnabled && (
        <p className="mb-6 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          Stripe Test Mode contributions are not set up in this development database yet. Proposal review and simulated purchase history remain available; no payment has been taken.
        </p>
      )}
      {purchases.data?.contributionsEnabled && !purchases.data.testCheckoutReady && (
        <p className="mb-6 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          Test Mode checkout is not configured for this development app yet. Contribution status is read-only until development credentials and webhook setup are complete.
        </p>
      )}

      {purchases.isLoading ? <SkeletonRows n={3} />
        : purchases.error ? <ErrorPanel error={purchases.error} onRetry={() => void purchases.refetch()} />
        : (
          <>
            <section aria-labelledby="purchase-proposals-heading">
              <h2 id="purchase-proposals-heading" className="mb-4 font-display text-2xl font-semibold">Purchase requests</h2>
              {!purchases.data?.proposals.length ? (
                <EmptyState title="No proposals yet" body="Compare an offer from the Shelf and propose an estimated CAD total for the household to review." />
              ) : (
                <ul className="space-y-4">
                  {purchases.data.proposals.map((proposal) => {
                    const isSample = proposal.productTitle.startsWith('[Homi sample] ');
                    const localDemoProposal = getApprovedPurchaseForLocalDemo(proposal);
                    const ownAllocation = proposal.allocations.find((allocation) => allocation.userId === userId);
                    const ownContribution = ownAllocation
                      ? proposal.contributions.find((entry) => entry.userId === ownAllocation.userId)
                      : undefined;
                    const ownContributionStatus = ownContribution
                      ? ownContribution.status === 'pending_test'
                        ? 'Awaiting verified Stripe event'
                        : ownContribution.status === 'paid_test'
                          ? 'Paid · Test Mode'
                          : ownContribution.status === 'failed_test'
                            ? 'Failed · Test Mode'
                            : 'Checkout expired · Test Mode'
                      : 'Not started';
                    const contributionReadiness = getContributionReadiness(
                      proposal.estimatedTotalCents,
                      proposal.allocations,
                      proposal.contributions,
                    );
                    const mayStartOwnContribution = purchases.data?.testCheckoutReady === true
                      && proposal.status === 'approved'
                      && !!ownAllocation
                      && ownAllocation.amountCents >= 50
                      && ownContribution?.status !== 'paid_test';
                    return (
                    <li key={proposal.id} data-testid={`purchase-proposal-${proposal.id}`} className="homi-surface rounded-3xl border border-card-border bg-card p-5 shadow-sm md:p-6">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs text-muted-foreground">{proposal.itemName} · proposed by {proposal.createdByName}</p>
                          <h3 className="mt-1 font-display text-xl font-semibold">{proposal.productTitle}</h3>
                          <p className="text-sm text-muted-foreground">{proposal.retailer}</p>
                        </div>
                        <span className="w-fit rounded-full bg-secondary px-3 py-1 text-xs font-medium">
                          {proposalState[proposal.status] ?? proposal.status}
                        </span>
                      </div>

                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        <div className="rounded-2xl bg-secondary/60 p-3">
                          <p className="text-xs text-muted-foreground">Estimated total</p>
                          <p className="mt-1 font-mono text-xl font-semibold">{cad(proposal.estimatedTotalCents)}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {proposal.estimateBasis === 'listing_price'
                              ? `Based on provider listing${proposal.currencyCode ? ` (${proposal.currencyCode})` : ''}; local price, tax and availability unverified.`
                              : 'Household CAD estimate; not a verified retailer quote.'}
                          </p>
                        </div>
                        <div className="rounded-2xl bg-secondary/60 p-3">
                          <p className="text-xs text-muted-foreground">{isSample ? 'Illustrative sample' : 'Product listing'}</p>
                          {proposal.listedPrice && <p className="mt-1 font-medium">Listed price: {proposal.listedPrice}{proposal.currencyCode ? ` ${proposal.currencyCode}` : ' · currency unconfirmed'}</p>}
                          <a className="homi-link mt-2 inline-flex items-center gap-1 text-sm" href={proposal.productUrl} target="_blank" rel="noopener noreferrer">
                            {isSample ? 'Browse retailer search' : 'Open product link'} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {isSample
                              ? 'Sample-only proposal. This opens retailer search results; the product, price, and availability are not verified.'
                              : 'Confirm current price and Calgary availability with the retailer.'}
                          </p>
                        </div>
                      </div>
                      <p className="mt-3 text-sm text-muted-foreground">
                        {proposal.packageCount} {proposal.packageCount === 1 ? 'package' : 'packages'} ·
                        {' '}adds {proposal.packageCount * proposal.unitsPerPackage} {proposal.inventoryUnit}
                        {' '}when an admin records the simulated purchase.
                      </p>

                      {purchases.data?.contributionsEnabled && ownAllocation && (
                        <section className="mt-4 rounded-2xl border border-dashed border-accent/45 bg-accent/5 p-4" aria-label="Your Stripe Test Mode contribution">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold">Stripe Test Mode contribution</h4>
                            <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-foreground">
                              TEST PAYMENT · CONTRIBUTION ONLY
                            </span>
                          </div>
                          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            A confirmed Test Mode share is required before an admin can record Homi’s simulation.
                            It is not a real payment, does not fund a retailer order, and does not update inventory.
                          </p>
                          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-secondary/50 px-3 py-2">
                            <span className="mr-auto text-sm">Your estimated amount: <span className="font-mono font-semibold">{cad(ownAllocation.amountCents)}</span></span>
                            <span className="text-xs text-muted-foreground">{ownContributionStatus}</span>
                            {mayStartOwnContribution && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="rounded-full"
                                disabled={contribution.isPending}
                                onClick={() => contribution.mutate({
                                  householdId,
                                  proposalId: proposal.id,
                                  data: { idempotencyKey: crypto.randomUUID() },
                                })}
                              >
                                {ownContribution?.status === 'pending_test'
                                  ? 'Continue Test Checkout'
                                  : ownContribution
                                    ? 'Try Test Checkout Again'
                                    : 'Contribute in Test Mode'}
                              </Button>
                            )}
                            {ownAllocation.amountCents > 0 && ownAllocation.amountCents < 50 && (
                              <span className="w-full text-xs text-muted-foreground">
                                Below Stripe’s CA$0.50 minimum; no checkout is available.
                              </span>
                            )}
                            {ownAllocation.amountCents === 0 && (
                              <span className="w-full text-xs text-muted-foreground">No contribution is due.</span>
                            )}
                          </div>
                        </section>
                      )}

                      {proposal.status === 'approved' && (
                        <section className="mt-4 rounded-2xl border border-border/80 bg-background/60 p-4" aria-label="Household contribution status">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h4 className="text-sm font-semibold">Household contributions</h4>
                            <span className="text-xs font-medium text-muted-foreground">
                              {purchases.data?.contributionsEnabled
                                ? `${contributionReadiness.paidCount} of ${contributionReadiness.requiredCount} shares paid`
                                : 'Payment status unavailable'}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            Every positive share must be confirmed as paid in Stripe Test Mode before the simulated purchase can be recorded.
                          </p>
                          {!purchases.data?.contributionsEnabled ? (
                            <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
                              Contribution records are not available, so recording is locked.
                            </p>
                          ) : (
                            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                              {contributionReadiness.entries.map(({ allocation, status }) => (
                                <li key={allocation.userId} className="flex items-center justify-between gap-3 rounded-xl bg-secondary/45 px-3 py-2 text-sm">
                                  <span className="min-w-0 truncate">{allocation.displayName ?? 'Roommate'}</span>
                                  <span className="shrink-0 text-right">
                                    <span className="font-mono text-xs">{cad(allocation.amountCents)}</span>
                                    <span className={`ml-2 text-xs ${status === 'paid' ? 'font-medium text-primary' : 'text-muted-foreground'}`}>
                                      {allocation.amountCents === 0 ? 'No share due' : status === 'paid' ? 'Paid · Test Mode' : status === 'pending' ? 'Pending' : status === 'failed' ? 'Failed' : status === 'cancelled' ? 'Expired' : status === 'invalid' ? 'Split needs review' : 'Not paid'}
                                    </span>
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>
                      )}

                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <span className="mr-auto text-xs text-muted-foreground">
                          {proposal.decisionByName
                            ? `${proposal.status === 'rejected' ? 'Rejected' : 'Approved'} by ${proposal.decisionByName}`
                            : `Created ${new Date(proposal.createdAt).toLocaleString()}`}
                        </span>
                        {isAdmin && proposal.status === 'awaiting_approval' && (
                          <>
                            <Button variant="outline" className="rounded-full" disabled={decision.isPending}
                              onClick={() => decision.mutate({ householdId, proposalId: proposal.id, data: { decision: 'reject' } })}>
                              Reject
                            </Button>
                            <Button className="rounded-full" disabled={decision.isPending}
                              onClick={() => decision.mutate({ householdId, proposalId: proposal.id, data: { decision: 'approve' } })}>
                              Approve proposal
                            </Button>
                          </>
                        )}
                        {isAdmin && proposal.status === 'approved' && (
                          <div className="ml-auto flex w-full flex-col items-start gap-2 sm:w-auto sm:items-end">
                            <span className="rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
                              Admin · Homi simulation
                            </span>
                            <Button className="rounded-full" disabled={record.isPending || !purchases.data?.contributionsEnabled || !contributionReadiness.ready}
                              onClick={() => record.mutate({ householdId, proposalId: proposal.id, data: { idempotencyKey: crypto.randomUUID() } })}>
                              Record simulated purchase
                            </Button>
                            <p className="max-w-sm text-xs leading-relaxed text-muted-foreground sm:text-right">
                              {contributionReadiness.ready
                                ? 'Records Homi’s simulation and inventory update. No retailer order or real payment occurs.'
                                : 'Locked until every positive household share is confirmed in Test Mode.'}
                            </p>
                          </div>
                        )}
                      </div>
                      {localDemoProposal && (
                        <LocalMockCheckoutDemo
                          proposalId={localDemoProposal.id}
                          proposal={{
                            productTitle: localDemoProposal.productTitle,
                            retailer: localDemoProposal.retailer,
                          }}
                        />
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section aria-labelledby="simulated-history-heading" className="mt-12">
              <div className="mb-4 flex items-center gap-2">
                <History className="h-5 w-5 text-accent" aria-hidden="true" />
                <h2 id="simulated-history-heading" className="font-display text-2xl font-semibold">Simulated purchase history</h2>
              </div>
              {!purchases.data?.history.length ? (
                <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">No simulated purchases have been recorded.</p>
              ) : (
                <ul className="space-y-3">
                  {purchases.data.history.map((entry) => (
                    <li key={entry.id} data-testid={`simulated-purchase-${entry.id}`} className="rounded-2xl border border-border bg-card p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="flex items-center gap-2 font-medium"><ReceiptText className="h-4 w-4 text-accent" aria-hidden="true" />{entry.itemName} · {entry.retailer}</p>
                          <p className="mt-1 text-sm">{entry.productTitle}</p>
                          {entry.inventoryUnitsAdded > 0 && entry.inventoryUnit ? (
                            <p className="mt-1 text-sm font-medium text-accent">
                              Inventory updated once: +{entry.inventoryUnitsAdded} {entry.inventoryUnit}
                            </p>
                          ) : (
                            <p className="mt-1 text-xs text-muted-foreground">
                              This older simulated record has no saved inventory adjustment.
                            </p>
                          )}
                          <p className="mt-1 font-mono text-xs text-muted-foreground">{entry.receiptCode} · {new Date(entry.createdAt).toLocaleString()}</p>
                        </div>
                        <span className="font-mono text-lg font-semibold">{cad(entry.totalCents)}</span>
                      </div>
                      <p className="mt-3 rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
                        Simulated record only. No retailer order, payment, delivery claim, or inventory change.
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {!!agentOverview.data?.proposals.some((proposal) => proposal.status === 'authorized') && (
              <section className="mt-12" aria-labelledby="agent-retailer-checkouts-heading">
                <div className="mb-4">
                  <p className="text-xs font-semibold uppercase tracking-[.15em] text-muted-foreground">Smart Shopping Assistant</p>
                  <h2 id="agent-retailer-checkouts-heading" className="font-display text-2xl font-semibold">Retailer checkout</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Crossmint sessions are separate from Stripe Test Mode contributions and Homi’s simulated purchase records.
                  </p>
                </div>
                <ul className="space-y-4">
                  {agentOverview.data.proposals
                    .filter((proposal) => proposal.status === 'authorized')
                    .map((proposal) => (
                      <li key={proposal.id} className="homi-surface rounded-3xl border border-card-border bg-card p-4 shadow-sm sm:p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-xs text-muted-foreground">Approved proposal · {proposal.authorizedByName ?? 'household admin'}</p>
                            <h3 className="mt-1 font-display text-lg font-semibold">Replenishment proposal</h3>
                          </div>
                          <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium">Admin approved</span>
                        </div>
                        <CrossmintCheckoutPanel
                          householdId={householdId}
                          proposal={proposal}
                          isAdmin={isAdmin}
                        />
                      </li>
                    ))}
                </ul>
              </section>
            )}

            {!!agentOverview.data?.orders.length && (
              <section className="mt-12" aria-labelledby="agent-expenses-heading">
                <div className="mb-4 flex items-center gap-2">
                  <ReceiptText className="h-5 w-5 text-accent" aria-hidden="true" />
                  <h2 id="agent-expenses-heading" className="font-display text-2xl font-semibold">Purchasing Agent order records</h2>
                </div>
                <p className="mb-4 text-sm text-muted-foreground">These simulated order records appear after an admin-authorized proposal is submitted.</p>
                <ul className="space-y-3">
                  {agentOverview.data.orders.map((order) => (
                    <li key={order.id} id={`agent-expense-${order.id}`} className="rounded-2xl border border-border bg-card p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold">Simulated order · {dateForPurchase(order.createdAt)}</p>
                          <p className="text-xs text-muted-foreground">Authorized by {order.authorizedByName} · requested by {order.requesterName}</p>
                        </div>
                        <span className="font-mono text-lg font-semibold">{cad(order.totalCents)}</span>
                      </div>
                      <Link href={`/purchasing-agent#agent-proposal-${order.proposalId}`} className="mt-3 inline-flex text-xs font-medium text-primary underline-offset-4 hover:underline">
                        View proposal and order details
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
    </div>
  );
}
