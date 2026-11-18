import { useEffect } from 'react';
import { ExternalLink, History, ReceiptText, ShieldCheck } from 'lucide-react';
import {
  getListPurchasesQueryKey,
  useDecidePurchaseProposal,
  useListPurchases,
  useRecordSimulatedPurchase,
  useStartPurchaseContribution,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { useHousehold } from '@/lib/household';
import { useAuth } from '@/lib/auth';
import { usePageMeta, errMsg } from '@/lib/util';
import { Button } from '@/components/ui/button';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { useToast } from '@/hooks/use-toast';

const cad = (cents: number) => new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD',
}).format(cents / 100);

const proposalState: Record<string, string> = {
  awaiting_approval: 'Awaiting admin approval',
  approved: 'Approved · ready for simulation',
  rejected: 'Rejected',
  recorded_simulated: 'Recorded as simulated',
};

export default function Purchases() {
  usePageMeta('Purchases', 'Review household purchase proposals and simulated purchase history.');
  const { current } = useHousehold();
  const { session } = useAuth();
  const userId = session?.user.id;
  const householdId = current?.id ?? '';
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const purchases = useListPurchases(householdId, {
    query: {
      enabled: !!householdId,
      queryKey: getListPurchasesQueryKey(householdId),
      refetchInterval: 20000,
      refetchOnWindowFocus: true,
    },
  });
  const decision = useDecidePurchaseProposal({
    mutation: {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
        toast({ title: 'Proposal decision saved' });
      },
      onError: (error) => toast({ title: 'Could not update proposal', description: errMsg(error), variant: 'destructive' }),
    },
  });
  const record = useRecordSimulatedPurchase({
    mutation: {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
        toast({ title: 'Simulated purchase recorded', description: 'No retailer order, payment, or inventory change occurred.' });
      },
      onError: (error) => toast({ title: 'Could not record simulation', description: errMsg(error), variant: 'destructive' }),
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('contribution');
    if (result === 'success') {
      toast({
        title: 'Returned from Stripe Test Mode',
        description: 'Homi waits for a verified Stripe webhook before changing contribution status.',
      });
    } else if (result === 'cancel') {
      toast({
        title: 'Test checkout cancelled',
        description: 'No purchase was completed. Contribution status is not changed by the redirect.',
      });
    } else {
      return;
    }
    params.delete('contribution');
    params.delete('proposal_id');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, [toast]);

  const isAdmin = current?.role === 'admin';
  return (
    <div className="max-w-4xl">
      <PageHead eyebrow="Decisions and estimates" title="Purchases" />
      <div className="mb-7 flex items-start gap-3 rounded-2xl border border-border bg-secondary/50 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <p>
          Homi records proposals and simulations. Optional Stripe contributions are Test Mode demonstrations only:
          they do not fund a purchase, transfer money, place a retailer order, or update inventory. Calgary stock
          and local checkout prices remain unverified.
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
              <h2 id="purchase-proposals-heading" className="mb-4 font-display text-2xl font-semibold">Roommate proposals</h2>
              {!purchases.data?.proposals.length ? (
                <EmptyState title="No proposals yet" body="Compare an offer from the Shelf and propose an estimated CAD total for the household to review." />
              ) : (
                <ul className="space-y-4">
                  {purchases.data.proposals.map((proposal) => (
                    <li key={proposal.id} data-testid={`purchase-proposal-${proposal.id}`} className="rounded-3xl border border-card-border bg-card p-5 md:p-6">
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
                          <p className="text-xs text-muted-foreground">Estimated household total</p>
                          <p className="mt-1 font-mono text-xl font-semibold">{cad(proposal.estimatedTotalCents)}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {proposal.estimateBasis === 'listing_price'
                              ? `Based on provider listing${proposal.currencyCode ? ` (${proposal.currencyCode})` : ''}; local price, tax and availability unverified.`
                              : 'Household-entered CAD estimate; not a retailer quote.'}
                          </p>
                        </div>
                        <div className="rounded-2xl bg-secondary/60 p-3">
                          <p className="text-xs text-muted-foreground">Product listing</p>
                          {proposal.listedPrice && <p className="mt-1 font-medium">Provider price: {proposal.listedPrice}{proposal.currencyCode ? ` ${proposal.currencyCode}` : ' · currency unconfirmed'}</p>}
                          <a className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline" href={proposal.productUrl} target="_blank" rel="noopener noreferrer">
                            Open product link <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                          <p className="mt-1 text-xs text-muted-foreground">Confirm current price and Calgary availability with the retailer.</p>
                        </div>
                      </div>

                      {proposal.allocations.length > 0 && (
                        <div className="mt-4 rounded-2xl border border-border p-3">
                          <p className="text-sm font-medium">Exact equal split of the estimate</p>
                          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                            {proposal.allocations.map((allocation) => (
                              <li key={allocation.userId} className="flex justify-between text-sm">
                                <span>{allocation.displayName}</span>
                                <span className="font-mono">{cad(allocation.amountCents)}</span>
                              </li>
                            ))}
                          </ul>
                          <p className="mt-2 text-xs text-muted-foreground">Whole-cent remainder is assigned in household join order so the amounts sum exactly.</p>
                        </div>
                      )}

                      {purchases.data?.contributionsEnabled && proposal.allocations.length > 0 && (
                        <section className="mt-4 rounded-2xl border border-border p-3" aria-label="Test Mode contributions">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold">Roommate contributions</h4>
                            <span className="rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-accent">
                              TEST MODE
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Test payments are not pooled and cannot complete or fund this purchase.
                          </p>
                          <ul className="mt-3 space-y-2">
                            {proposal.allocations.map((allocation) => {
                              const latest = proposal.contributions.find((entry) => entry.userId === allocation.userId);
                              const isOwn = allocation.userId === userId;
                              const statusText = latest
                                ? latest.status === 'pending_test'
                                  ? 'Awaiting verified Stripe event'
                                  : latest.status === 'paid_test'
                                    ? 'Paid · Test Mode'
                                    : latest.status === 'failed_test'
                                      ? 'Failed · Test Mode'
                                      : 'Checkout expired · Test Mode'
                                : 'Not started';
                              const mayStart = purchases.data?.testCheckoutReady === true
                                && isOwn
                                && proposal.status === 'approved'
                                && allocation.amountCents >= 50
                                && latest?.status !== 'paid_test';
                              return (
                                <li key={allocation.userId} className="flex flex-wrap items-center gap-2 rounded-xl bg-secondary/50 px-3 py-2">
                                  <span className="min-w-[7rem] flex-1 text-sm">{allocation.displayName}</span>
                                  <span className="font-mono text-sm">{cad(allocation.amountCents)}</span>
                                  <span className="w-full text-xs text-muted-foreground sm:w-auto sm:min-w-48">{statusText}</span>
                                  {mayStart && (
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
                                      {latest?.status === 'pending_test'
                                        ? 'Continue Test Checkout'
                                        : latest
                                          ? 'Try Test Checkout Again'
                                          : 'Contribute in Test Mode'}
                                    </Button>
                                  )}
                                  {isOwn && allocation.amountCents > 0 && allocation.amountCents < 50 && (
                                    <span className="w-full text-xs text-muted-foreground">
                                      Below Stripe’s CA$0.50 minimum; no checkout is available.
                                    </span>
                                  )}
                                  {isOwn && allocation.amountCents === 0 && (
                                    <span className="w-full text-xs text-muted-foreground">No contribution is due for this split.</span>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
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
                              Approve split
                            </Button>
                          </>
                        )}
                        {isAdmin && proposal.status === 'approved' && (
                          <Button className="rounded-full" disabled={record.isPending}
                            onClick={() => record.mutate({ householdId, proposalId: proposal.id, data: { idempotencyKey: crypto.randomUUID() } })}>
                            Record simulated purchase
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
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
                          <p className="mt-1 font-mono text-xs text-muted-foreground">{entry.receiptCode} · {new Date(entry.createdAt).toLocaleString()}</p>
                        </div>
                        <span className="font-mono text-lg font-semibold">{cad(entry.totalCents)}</span>
                      </div>
                      <p className="mt-3 rounded-xl bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
                        Simulated record only. No retailer order, payment, delivery claim, or inventory change.
                      </p>
                      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                        {entry.allocations.map((allocation) => (
                          <li key={allocation.userId}>{allocation.displayName}: <span className="font-mono">{cad(allocation.amountCents)}</span></li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
    </div>
  );
}
