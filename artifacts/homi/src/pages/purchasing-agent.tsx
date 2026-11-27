import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Clock3,
  ExternalLink,
  PackageCheck,
  ReceiptText,
  Send,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import {
  getGetPurchasingAgentOverviewQueryKey,
  getListPurchasesQueryKey,
  useGetPurchasingAgentOverview,
  useSubmitPurchasingAgentRequest,
  useDecidePurchasingAgentProposal,
  useSubmitAuthorizedAgentProposal,
  useStartPurchaseContribution,
  type AgentRecommendation,
  type AgentRequestResult,
  useUpdatePurchasingAgentLimits,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { useHousehold } from '@/lib/household';
import { useAuth } from '@/lib/auth';
import { playSound } from '@/lib/sound-effects';
import { usePageMeta, errMsg } from '@/lib/util';
import { Button } from '@/components/ui/button';
import { PageHead, ErrorPanel } from '@/components/homi';
import { useToast } from '@/hooks/use-toast';
import { CrossmintCheckoutPanel } from '@/components/crossmint-checkout-panel';
import { getContributionReadiness } from '@/lib/purchase-contribution-readiness';

const cad = (cents: number) => new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
}).format(cents / 100);

const dateTime = (value: string) => new Intl.DateTimeFormat('en-CA', {
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(value));

function unitPriceLabel(product: AgentRecommendation['topPick']) {
  const estimatedPackageTotal = product.unitPriceCents
    + Math.round(product.unitPriceCents * 0.05)
    + 150;
  if (product.measureAmount && product.measureUnit) {
    return `estimated ${cad(estimatedPackageTotal / product.measureAmount)} per ${product.measureUnit}, including sample tax and shipping`;
  }
  return `${cad(estimatedPackageTotal)} per package including sample tax and shipping · no comparable unit measure`;
}

const statusLabel: Record<string, string> = {
  pending_admin_authorization: 'Waiting for an admin',
  authorized: 'Approved · ready to simulate',
  rejected: 'Not approved',
  expired: 'Authorization expired',
  invalidated: 'Needs a fresh review',
  submitted_simulated: 'Simulation recorded',
  simulated_confirmed: 'Simulation recorded',
  submitted: 'Request received',
  proposed: 'Proposal prepared',
  no_match: 'No suitable match',
};

function SkeletonBlock() {
  return (
    <div className="space-y-5" aria-label="Loading purchasing agent">
      <div className="h-44 animate-pulse rounded-[2rem] bg-muted/70" />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_.8fr]">
        <div className="h-72 animate-pulse rounded-[2rem] bg-muted/60" />
        <div className="h-72 animate-pulse rounded-[2rem] bg-muted/50" />
      </div>
    </div>
  );
}

function Recommendations({ recommendations }: { recommendations: AgentRecommendation[] }) {
  if (!recommendations.length) return null;
  return (
    <section className="mt-7" aria-labelledby="recommendations-heading">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
        <h3 id="recommendations-heading" className="font-display text-xl font-semibold">Recommendations from this request</h3>
      </div>
      <ul className="grid gap-3">
        {recommendations.map((recommendation) => (
          <li key={`${recommendation.inventoryItemId}-${recommendation.requestedItem}`} className="rounded-2xl border border-border/80 bg-background/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">For {recommendation.requestedItem}</p>
            <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h4 className="font-semibold">{recommendation.topPick.name}</h4>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {recommendation.topPick.brand} · {recommendation.topPick.size} · {recommendation.topPick.retailer}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Sample estimate: {cad(recommendation.topPick.unitPriceCents)} per package · {unitPriceLabel(recommendation.topPick)} · sample catalog status: {recommendation.topPick.stockStatus.replaceAll('_', ' ')}
                </p>
              </div>
              <a
                href={recommendation.topPick.productUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="homi-link inline-flex w-fit items-center gap-1 text-sm"
              >
                Search retailer <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
            {!!recommendation.alternatives.length && (
              <div className="mt-3 border-t border-border/70 pt-3">
                <p className="text-xs font-medium text-muted-foreground">Alternatives returned by Homi</p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {recommendation.alternatives.map((alternative) => (
                    <li key={alternative.sku}>
                      <a href={alternative.productUrl} target="_blank" rel="noopener noreferrer"
                        className="homi-link inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1.5 text-xs">
                         {alternative.brand} · {alternative.name} · {cad(alternative.unitPriceCents)} sample ({unitPriceLabel(alternative)})
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function PurchasingAgent() {
  usePageMeta('Smart shopping assistant', 'Request household replenishment, review estimates, and track accountable simulated orders.');
  const { current } = useHousehold();
  const householdId = current?.id ?? '';
  const isAdmin = current?.role === 'admin';
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [message, setMessage] = useState('');
  const [monthlyLimitInput, setMonthlyLimitInput] = useState('300');
  const [latestResult, setLatestResult] = useState<AgentRequestResult | null>(null);
  const [comments, setComments] = useState<Record<string, string>>({});
  const requestKey = useRef<{ message: string; key: string } | null>(null);
  const overview = useGetPurchasingAgentOverview(householdId, {
    query: {
      enabled: !!householdId,
      queryKey: getGetPurchasingAgentOverviewQueryKey(householdId),
      refetchOnWindowFocus: true,
    },
  });

  const refreshOverview = () => queryClient.invalidateQueries({
    queryKey: getGetPurchasingAgentOverviewQueryKey(householdId),
  });
  const refreshPurchases = () => queryClient.invalidateQueries({
    queryKey: getListPurchasesQueryKey(householdId),
  });

  const requestMutation = useSubmitPurchasingAgentRequest();
  const decisionMutation = useDecidePurchasingAgentProposal();
  const submitMutation = useSubmitAuthorizedAgentProposal();
  const contributionMutation = useStartPurchaseContribution();
  const limitsMutation = useUpdatePurchasingAgentLimits();

  useEffect(() => {
    if (overview.data) setMonthlyLimitInput(String(overview.data.limits.monthlyLimitCents / 100));
  }, [overview.data?.limits.monthlyLimitCents, householdId]);

  const sendRequest = (rawMessage: string, restockItemId?: string) => {
    const cleanMessage = rawMessage.trim();
    if (!cleanMessage || !householdId || requestMutation.isPending) return;
    const requestIdentity = `${restockItemId ?? ''}\n${cleanMessage}`;
    if (!requestKey.current || requestKey.current.message !== requestIdentity) {
      requestKey.current = { message: requestIdentity, key: crypto.randomUUID() };
    }
    requestMutation.mutate(
      {
        householdId,
        data: {
          message: cleanMessage,
          idempotencyKey: requestKey.current.key,
          ...(restockItemId ? { restockItemId } : {}),
        },
      },
      {
        onSuccess: async (result) => {
          const requestEventKey = requestKey.current?.key;
          requestKey.current = null;
          setLatestResult(result);
          setMessage('');
          await Promise.all([refreshOverview(), refreshPurchases()]);
          playSound('ai-complete', userId, { eventKey: `agent-request:${householdId}:${requestEventKey ?? result.activity[0]?.id ?? 'completed'}` });
          toast({ title: 'Draft ready for review', description: 'Nothing was ordered. A household admin must authorize the exact proposal.', variant: 'success' });
        },
        onError: (error) => {
          playSound('error', userId, { eventKey: `agent-request-error:${householdId}:${requestKey.current?.key ?? 'request'}` });
          toast({ title: 'Request could not be sent', description: errMsg(error), variant: 'destructive' });
        },
      },
    );
  };

  const onSubmitRequest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    sendRequest(message);
  };

  const updateMonthlyLimit = () => {
    const dollars = Number(monthlyLimitInput);
    if (!Number.isInteger(dollars) || dollars < 50 || dollars > 300 || dollars % 5 !== 0 || !householdId) return;
    limitsMutation.mutate(
      { householdId, data: { monthlyLimitCents: dollars * 100 } },
      {
        onSuccess: async () => {
          await Promise.all([refreshOverview(), refreshPurchases()]);
          toast({ title: 'Household limit updated', description: 'Existing proposals were checked against the new limit.', variant: 'success' });
        },
        onError: (error) => {
          playSound('error', userId, { eventKey: `agent-limit-error:${householdId}` });
          toast({ title: 'Limit could not be saved', description: errMsg(error), variant: 'destructive' });
        },
      },
    );
  };
  const monthlyLimitIsValid = Number.isInteger(Number(monthlyLimitInput))
    && Number(monthlyLimitInput) >= 50
    && Number(monthlyLimitInput) <= 300
    && Number(monthlyLimitInput) % 5 === 0;

  const decide = (proposalId: string, decision: 'approve' | 'reject') => {
    decisionMutation.mutate(
      {
        householdId,
        proposalId,
        data: { decision, comment: comments[proposalId]?.trim() || null },
      },
      {
        onSuccess: async () => {
          await refreshOverview();
          if (decision === 'approve') {
            playSound('approval', userId, { eventKey: `agent-approval:${householdId}:${proposalId}` });
          }
          toast({
            title: decision === 'approve' ? 'Proposal approved' : 'Proposal rejected',
            description: decision === 'approve' ? 'The household admin authorized this proposal.' : 'No purchase was recorded.',
            variant: 'success',
          });
        },
        onError: (error) => {
          playSound('error', userId, { eventKey: `agent-decision-error:${householdId}:${proposalId}` });
          toast({ title: 'Decision could not be saved', description: errMsg(error), variant: 'destructive' });
        },
      },
    );
  };

  const startLineContribution = (proposalId: string) => {
    contributionMutation.mutate(
      {
        householdId,
        proposalId,
        data: { idempotencyKey: crypto.randomUUID() },
      },
      {
        onSuccess: (result) => {
          void refreshOverview();
          if (result.checkoutUrl) {
            window.location.assign(result.checkoutUrl);
            return;
          }
          toast({
            title: result.status === 'paid_test' ? 'Already paid in Test Mode' : 'Test contribution not started',
            description: result.status === 'paid_test'
              ? 'This household share is already confirmed.'
              : 'No checkout link was returned. Refresh the page and try again.',
            variant: result.status === 'paid_test' ? 'success' : 'destructive',
          });
        },
        onError: (error) => {
          toast({ title: 'Test contribution could not start', description: errMsg(error), variant: 'destructive' });
        },
      },
    );
  };

  const submitAuthorized = (proposalId: string) => {
    submitMutation.mutate(
      { householdId, proposalId, data: { idempotencyKey: crypto.randomUUID() } },
      {
        onSuccess: async () => {
          await Promise.all([refreshOverview(), refreshPurchases()]);
          playSound('simulated-purchase', userId, { eventKey: `agent-simulation:${householdId}:${proposalId}` });
          toast({
            title: 'Simulation recorded',
            description: 'This is a simulated order only. No payment or retailer order was made.',
            variant: 'success',
          });
        },
        onError: (error) => {
          playSound('error', userId, { eventKey: `agent-simulation-error:${householdId}:${proposalId}` });
          toast({ title: 'Could not record simulation', description: errMsg(error), variant: 'destructive' });
        },
      },
    );
  };

  const data = overview.data;
  const usedPercent = data
    ? Math.min(100, Math.max(0, data.limits.monthlySpentCents / data.limits.monthlyLimitCents * 100))
    : 0;
  const recommendations = latestResult?.recommendations ?? [];
  const latestProposal = latestResult?.proposal;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead eyebrow="Shared essentials · considered together" title="Smart shopping assistant" description="Turn low-stock needs into drafts that always wait for household admin approval." />
      <div className="mb-7 flex items-start gap-3 rounded-2xl border border-primary/10 bg-secondary/50 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>
          Product names, prices, stock labels, and retailer links are illustrative sample data—not verified offers. Homi prepares an estimated CAD proposal for review; an admin must authorize the exact proposal before it can be recorded. Any resulting order is simulated: no real payment or retailer order occurs.
        </p>
      </div>

      {overview.isLoading ? <SkeletonBlock />
        : overview.error ? <ErrorPanel error={overview.error} onRetry={() => void overview.refetch()} />
        : !data ? (
          <div className="rounded-3xl border border-dashed border-border bg-card p-8 text-center">
            <AlertCircle className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 font-display text-xl font-semibold">Purchasing details are unavailable</h2>
            <p className="mt-1 text-sm text-muted-foreground">Refresh to try loading this household’s purchasing information again.</p>
            <Button className="mt-4 rounded-full" onClick={() => void overview.refetch()}>Try again</Button>
          </div>
        ) : (
          <>
            <div className="grid gap-5 lg:grid-cols-[1.35fr_.8fr]">
              <section className="homi-surface relative overflow-hidden rounded-[2rem] border border-primary/10 bg-card p-5 shadow-sm sm:p-7" aria-labelledby="request-heading">
                <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full bg-accent/15 blur-3xl" />
                <div className="relative">
                  <div className="flex items-start gap-3">
                    <span className="rounded-2xl bg-secondary p-3 text-primary"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[.16em] text-muted-foreground">Tell Homi what’s running low</p>
                      <h2 id="request-heading" className="mt-1 font-display text-2xl font-semibold">What does your household need?</h2>
                    </div>
                  </div>
                  <form className="mt-5" onSubmit={onSubmitRequest}>
                    {!!data.lowStockSuggestions.length && (
                      <section className="mb-5 rounded-2xl border border-accent/25 bg-accent/5 p-4" aria-labelledby="low-stock-suggestions-heading">
                        <div className="flex items-center gap-2">
                          <PackageCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                          <h3 id="low-stock-suggestions-heading" className="font-semibold">Suggested from your shelf</h3>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">Suggestions use current quantities and each item’s restock target. They create drafts only; the household admin still must authorize the exact proposal.</p>
                        <ul className="mt-3 space-y-2">
                          {data.lowStockSuggestions.map((suggestion) => (
                            <li key={suggestion.inventoryItemId} className="flex flex-col gap-2 rounded-xl bg-background/80 p-3 sm:flex-row sm:items-center">
                              <div className="min-w-0 flex-1">
                                <p className="font-medium">{suggestion.itemName}</p>
                                <p className="text-xs text-muted-foreground">
                                  On hand {suggestion.currentQuantity} {suggestion.unit} · low at {suggestion.lowThreshold} · target {suggestion.parLevel}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  Suggest {suggestion.suggestedQuantity} {suggestion.unit} to reach target
                                  {suggestion.usualMonthlyConsumption === null
                                    ? ' · no recent use recorded'
                                    : ` · ${suggestion.usualMonthlyConsumption} ${suggestion.unit} used in 30 days`}
                                </p>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="rounded-full"
                                disabled={requestMutation.isPending || data.remainingRequestsToday === 0 || suggestion.suggestedQuantity <= 0}
                                onClick={() => sendRequest(
                                  `Restock ${suggestion.itemName} to its household target.`,
                                  suggestion.inventoryItemId,
                                )}
                              >
                                {requestMutation.isPending ? 'Preparing…' : 'Create draft'}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <label htmlFor="purchasing-request" className="sr-only">Describe the household essentials to replenish</label>
                    <textarea
                      id="purchasing-request"
                      data-testid="input-purchasing-request"
                      value={message}
                      onChange={(event) => setMessage(event.target.value)}
                      maxLength={1200}
                      rows={4}
                      placeholder="For example: We’re nearly out of dish soap and need two packs of paper towels before the weekend."
                      className="w-full resize-y rounded-2xl border border-input bg-background/80 px-4 py-3 text-sm leading-relaxed outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
                      required
                    />
                    <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center">
                      <p className="mr-auto text-xs text-muted-foreground">
                        {data.remainingRequestsToday} requests remaining today
                      </p>
                      <Button type="submit" className="rounded-full" disabled={requestMutation.isPending || data.remainingRequestsToday === 0 || message.trim().length < 3}>
                        <Send className={`mr-2 h-4 w-4 ${requestMutation.isPending ? 'animate-pulse' : ''}`} aria-hidden="true" />
                        {requestMutation.isPending ? 'Preparing request…' : 'Send request'}
                      </Button>
                    </div>
                    {requestMutation.isPending && (
                      <div className="mt-4 flex items-center gap-2 rounded-2xl border border-primary/10 bg-secondary/30 px-4 py-3 text-sm text-muted-foreground" role="status" aria-live="polite" aria-label="Preparing recommendations">
                        <Sparkles className="h-4 w-4 shrink-0 animate-pulse text-primary" aria-hidden="true" />
                        <span>Homi is checking the household catalog and preparing recommendations</span>
                        <span className="flex gap-1" aria-hidden="true">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary [animation-delay:150ms]" />
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary [animation-delay:300ms]" />
                        </span>
                      </div>
                    )}
                  </form>
                  <Recommendations recommendations={recommendations} />
                  {latestProposal && (
                    <div className="mt-5 rounded-2xl border border-primary/15 bg-secondary/40 p-4" aria-live="polite">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-semibold">Estimated proposal</h3>
                        <span className="rounded-full bg-card px-3 py-1 text-xs font-medium">{statusLabel[latestProposal.status] ?? latestProposal.status}</span>
                      </div>
                      <p className="mt-2 font-mono text-2xl font-semibold">{cad(latestProposal.totalCents)}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Server estimate · CAD · subtotal {cad(latestProposal.subtotalCents)} · tax {cad(latestProposal.taxCents)} · shipping {cad(latestProposal.shippingCents)}
                      </p>
                      <ul className="mt-3 space-y-2 border-t border-border/70 pt-3">
                        {latestProposal.lines.map((line) => (
                          <li key={line.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
                            <span>{line.quantity} × {line.brand} {line.name} <span className="text-muted-foreground">({line.size})</span></span>
                            <span className="font-mono">{cad(line.totalCents)}</span>
                          </li>
                        ))}
                      </ul>
                      {!!latestProposal.warnings.length && (
                        <ul className="mt-3 space-y-1 rounded-xl bg-accent/15 p-3 text-xs">
                          {latestProposal.warnings.map((warning, index) => <li key={`${index}-${warning}`} className="flex gap-2"><AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{warning}</li>)}
                        </ul>
                      )}
                    </div>
                  )}
                  {!!latestResult?.activity.length && (
                    <details className="mt-4 rounded-2xl border border-border/80 bg-background/60 p-4">
                      <summary className="cursor-pointer text-sm font-semibold">
                        Agent activity for this request ({latestResult.activity.length})
                      </summary>
                      <ol className="mt-3 space-y-2 border-t border-border/70 pt-3">
                        {latestResult.activity.map((entry) => (
                          <li key={entry.id} className="flex flex-col gap-1 text-sm sm:flex-row sm:justify-between">
                            <span>{entry.summary}</span>
                            <time className="shrink-0 text-xs text-muted-foreground">{dateTime(entry.createdAt)}</time>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
              </section>

              <aside className="space-y-5">
                <section className="rounded-[2rem] border border-card-border bg-card p-5 sm:p-6" aria-labelledby="spending-heading">
                  <div className="flex items-center gap-3">
                    <span className="rounded-xl bg-accent/15 p-2.5 text-primary"><Wallet className="h-4 w-4" aria-hidden="true" /></span>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[.14em] text-muted-foreground">Monthly household limit</p>
                      <h2 id="spending-heading" className="font-display text-xl font-semibold">{cad(data.limits.monthlyLimitCents)}</h2>
                    </div>
                  </div>
                  <div className="mt-5 flex items-baseline justify-between gap-3">
                    <span className="font-mono text-lg font-semibold">{cad(data.limits.monthlySpentCents)} <span className="font-sans text-xs font-normal text-muted-foreground">used</span></span>
                    <span className="text-xs text-muted-foreground">{cad(Math.max(0, data.limits.monthlyLimitCents - data.limits.monthlySpentCents))} remaining</span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Monthly spending limit used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(usedPercent)}>
                    <div className="meter-fill h-full rounded-full bg-primary" style={{ width: `${usedPercent}%` }} />
                  </div>
                  <dl className="mt-5 space-y-2 border-t border-border/70 pt-4 text-sm">
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Per-order cap</dt><dd className="font-mono">{cad(data.limits.perOrderCents)}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Per-item cap</dt><dd className="font-mono">{cad(data.limits.perItemCents)}</dd></div>
                    <div><dt className="text-muted-foreground">Categories requiring approval</dt><dd className="mt-1">{data.limits.categoriesRequiringApproval.length ? data.limits.categoriesRequiringApproval.join(', ') : 'None listed'}</dd></div>
                  </dl>
                  {isAdmin ? (
                    <div className="mt-4 border-t border-border/70 pt-4">
                      <label htmlFor="monthly-purchase-limit" className="text-sm font-medium">Set monthly household limit</label>
                      <div className="mt-2 flex gap-2">
                        <div className="relative min-w-0 flex-1">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">CA$</span>
                          <input
                            id="monthly-purchase-limit"
                            data-testid="input-monthly-agent-limit"
                            type="number"
                            min={50}
                            max={300}
                            step={5}
                            value={monthlyLimitInput}
                            onChange={(event) => setMonthlyLimitInput(event.target.value)}
                            className="w-full rounded-xl border border-input bg-background py-2 pl-12 pr-3 text-sm"
                          />
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="rounded-full"
                          disabled={limitsMutation.isPending || !monthlyLimitIsValid || Number(monthlyLimitInput) === data.limits.monthlyLimitCents / 100}
                          onClick={updateMonthlyLimit}
                        >
                          {limitsMutation.isPending ? 'Saving…' : 'Save'}
                        </Button>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">CA$50–CA$300, in CA$5 increments. The per-order cap is the lower of CA$100 or this limit.</p>
                      {!monthlyLimitIsValid && <p className="mt-1 text-xs text-destructive" role="alert">Enter a whole-dollar amount from CA$50 to CA$300 in CA$5 increments.</p>}
                    </div>
                  ) : (
                    <p className="mt-4 border-t border-border/70 pt-4 text-xs text-muted-foreground">Only a household admin can change the monthly limit.</p>
                  )}
                  {data.limits.monthlySpentCents >= data.limits.monthlyLimitCents && (
                    <p className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive" role="status">
                      The monthly limit is reached. New orders are blocked until the monthly reset or an admin changes the limit.
                    </p>
                  )}
                </section>
              </aside>
            </div>

            <section className="mt-10" aria-labelledby="proposals-heading">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[.15em] text-muted-foreground">Review together</p>
                  <h2 id="proposals-heading" className="font-display text-2xl font-semibold">Household proposals</h2>
                </div>
                {!isAdmin && <span className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">Admin authorization required</span>}
              </div>
              {data.proposals.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-border bg-card/60 p-6 text-sm text-muted-foreground">
                  No proposals yet. Send a replenishment request to see server-returned recommendations and an estimated proposal here.
                </div>
              ) : (
                <ul className="space-y-4">
                  {data.proposals.map((proposal) => {
                    const lineReadiness = proposal.lines.map((line) => ({
                      line,
                      readiness: getContributionReadiness(line.totalCents, line.allocations, line.contributions),
                    }));
                    const allSharesPaid = data.contributionsEnabled
                      && lineReadiness.length > 0
                      && lineReadiness.every(({ readiness }) => readiness.ready);
                    const requiredShares = lineReadiness.reduce((sum, entry) => sum + entry.readiness.requiredCount, 0);
                    const paidShares = lineReadiness.reduce((sum, entry) => sum + entry.readiness.paidCount, 0);
                    return (
                    <li key={proposal.id} id={`agent-proposal-${proposal.id}`} data-testid={`agent-proposal-${proposal.id}`} className="homi-surface rounded-[1.75rem] border border-card-border bg-card p-5 shadow-sm sm:p-6">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="text-xs text-muted-foreground">Requested by {proposal.createdByName} · {dateTime(proposal.createdAt)}</p>
                          <h3 className="mt-1 font-display text-xl font-semibold">Replenishment proposal</h3>
                          {proposal.authorizedByName && <p className="mt-1 text-sm text-muted-foreground">Authorized by {proposal.authorizedByName}</p>}
                        </div>
                        <span className="w-fit rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold" data-testid={`status-agent-proposal-${proposal.id}`}>
                          {statusLabel[proposal.status] ?? proposal.status.replaceAll('_', ' ')}
                        </span>
                      </div>
                      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <div className="rounded-2xl bg-secondary/60 p-3"><p className="text-xs text-muted-foreground">Estimated total</p><p className="mt-1 font-mono text-lg font-semibold">{cad(proposal.totalCents)}</p></div>
                        <div className="rounded-2xl bg-secondary/60 p-3"><p className="text-xs text-muted-foreground">Items subtotal</p><p className="mt-1 font-mono">{cad(proposal.subtotalCents)}</p></div>
                        <div className="rounded-2xl bg-secondary/60 p-3"><p className="text-xs text-muted-foreground">Tax estimate</p><p className="mt-1 font-mono">{cad(proposal.taxCents)}</p></div>
                        <div className="rounded-2xl bg-secondary/60 p-3"><p className="text-xs text-muted-foreground">Shipping estimate</p><p className="mt-1 font-mono">{cad(proposal.shippingCents)}</p></div>
                      </div>
                      <p className="mt-3 text-xs text-muted-foreground">Monthly amount remaining after this proposal: {cad(proposal.remainingMonthlyCents)}. Estimates can change; verify retailer details before any real-world purchase.</p>
                      <div className="mt-5 overflow-hidden rounded-2xl border border-border/80">
                        <div className="flex items-center gap-2 border-b border-border/80 bg-secondary/40 px-4 py-3">
                          <ReceiptText className="h-4 w-4 text-primary" aria-hidden="true" />
                          <h4 className="text-sm font-semibold">Shopping list</h4>
                        </div>
                        <ul className="divide-y divide-border/70">
                          {proposal.lines.map((line) => (
                            <li key={line.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0">
                                <p className="font-medium">{line.quantity} × {line.brand} {line.name} <span className="font-normal text-muted-foreground">· {line.size}</span></p>
                                <p className="mt-1 text-xs text-muted-foreground">{line.category} · {line.retailer} · SKU {line.sku}</p>
                                <p className="mt-1 text-xs text-muted-foreground">{line.rationale} Package quantity: {line.unitsPerPackage} {line.inventoryUnit} per package.</p>
                                <a href={line.productUrl} target="_blank" rel="noopener noreferrer" className="homi-link mt-1 inline-flex items-center gap-1 text-xs">
                                  Search at retailer <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              </div>
                              <div className="shrink-0 text-left sm:text-right">
                                <p className="font-mono text-sm font-semibold">{cad(line.totalCents)}</p>
                                <p className="text-xs text-muted-foreground">{cad(line.unitPriceCents)} per package · tax {cad(line.taxCents)}</p>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                      {proposal.status === 'authorized' && (
                        <section className="mt-4 rounded-2xl border border-border/80 bg-background/60 p-4" aria-label="Shopping list contribution status">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h4 className="text-sm font-semibold">Roommate contributions · Stripe Test Mode</h4>
                            <span className="text-xs font-medium text-muted-foreground">
                              {data.contributionsEnabled
                                ? `${paidShares} of ${requiredShares} shares paid`
                                : 'Payment status unavailable'}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            Each positive share must be confirmed before the admin can record this simulated order. Test Mode contributions are not real payments and do not fund a retailer order.
                          </p>
                          {!data.contributionsEnabled ? (
                            <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
                              Contribution records are unavailable, so simulated submission is locked.
                            </p>
                          ) : (
                            <ul className="mt-3 space-y-3">
                              {lineReadiness.map(({ line, readiness }) => {
                                const ownShare = line.allocations.find((allocation) => allocation.userId === userId);
                                const ownStatus = readiness.entries.find((entry) => entry.allocation.userId === userId)?.status;
                                const canStartCheckout = proposal.status === 'authorized'
                                  && !!ownShare
                                  && ownShare.amountCents >= 50
                                  && ownStatus !== 'paid'
                                  && data.testCheckoutReady;
                                return (
                                  <li key={line.id} className="rounded-xl bg-secondary/35 p-3">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-sm font-medium">{line.name} · {cad(line.totalCents)}</span>
                                      <span className="text-xs text-muted-foreground">
                                        {readiness.paidCount} / {readiness.requiredCount} shares paid
                                      </span>
                                    </div>
                                    <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                                      {readiness.entries.map(({ allocation, status }) => (
                                        <li key={allocation.userId} className="flex items-center justify-between gap-2 text-xs">
                                          <span className="min-w-0 truncate">{allocation.displayName ?? 'Roommate'}</span>
                                          <span className="shrink-0 text-right">
                                            {cad(allocation.amountCents)} · {allocation.amountCents === 0
                                              ? 'No share due'
                                              : status === 'paid' ? 'Paid · Test Mode'
                                                : status === 'pending' ? 'Pending'
                                                  : status === 'failed' ? 'Failed'
                                                    : status === 'cancelled' ? 'Expired'
                                                      : status === 'invalid' ? 'Split needs review' : 'Not paid'}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                    {ownShare && ownShare.amountCents > 0 && ownStatus !== 'paid' && (
                                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                                        <span className="text-xs text-muted-foreground">
                                          Your share: {cad(ownShare.amountCents)}
                                          {ownShare.amountCents < 50
                                            ? ' · below Stripe’s CA$0.50 minimum'
                                            : ownStatus === 'pending' ? ' · payment pending' : ''}
                                        </span>
                                        {canStartCheckout && (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="rounded-full"
                                            disabled={contributionMutation.isPending}
                                            onClick={() => startLineContribution(line.purchaseProposalId)}
                                          >
                                            {ownStatus === 'pending' ? 'Continue Test Checkout' : 'Pay my Test Mode share'}
                                          </Button>
                                        )}
                                      </div>
                                    )}
                                    {ownShare && ownShare.amountCents >= 50 && ownStatus !== 'paid' && !data.testCheckoutReady && (
                                      <p className="mt-2 text-xs text-muted-foreground">Test Mode checkout is not configured here; this share cannot be paid yet.</p>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </section>
                      )}
                      {!!proposal.warnings.length && (
                        <ul className="mt-4 space-y-2 rounded-2xl border border-accent/30 bg-accent/10 p-4 text-sm" aria-label="Proposal warnings">
                          {proposal.warnings.map((warning, index) => <li key={`${index}-${warning}`} className="flex gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{warning}</li>)}
                        </ul>
                      )}
                      {proposal.decisionComment && <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-sm"><span className="font-medium">Admin note: </span>{proposal.decisionComment}</p>}
                      {proposal.authorizationExpiresAt && proposal.status === 'authorized' && (
                        <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />Authorization expires {dateTime(proposal.authorizationExpiresAt)}</p>
                      )}
                      {proposal.status === 'pending_admin_authorization' && (
                        isAdmin ? (
                          <div className="mt-5 border-t border-border/70 pt-4">
                            <label htmlFor={`decision-comment-${proposal.id}`} className="mb-1.5 block text-xs font-medium text-muted-foreground">Optional note for the household</label>
                            <textarea id={`decision-comment-${proposal.id}`} value={comments[proposal.id] ?? ''}
                              onChange={(event) => setComments((existing) => ({ ...existing, [proposal.id]: event.target.value }))}
                              maxLength={500} rows={2} className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                            <div className="mt-3 flex flex-wrap justify-end gap-2">
                              <Button variant="outline" className="rounded-full" disabled={decisionMutation.isPending} onClick={() => decide(proposal.id, 'reject')}>Reject proposal</Button>
                          <Button className="rounded-full" disabled={decisionMutation.isPending || proposal.warnings.some((warning) => warning.startsWith('Current limit check:'))} onClick={() => decide(proposal.id, 'approve')}><Check className="mr-2 h-4 w-4" aria-hidden="true" />Approve proposal</Button>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-4 flex items-center gap-2 rounded-xl bg-secondary/50 px-3 py-2 text-sm text-muted-foreground"><Clock3 className="h-4 w-4" aria-hidden="true" />Waiting for an admin to review. Members cannot approve or reject proposals.</p>
                        )
                      )}
                      {isAdmin && proposal.status === 'authorized' && (
                        <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-primary/15 bg-secondary/35 p-4 sm:flex-row sm:items-center">
                          <p className="mr-auto text-xs text-muted-foreground">
                            {allSharesPaid
                              ? 'All household shares are confirmed in Test Mode. Recording updates Homi inventory only; no real payment or retailer order occurs.'
                              : `${paidShares} of ${requiredShares} household shares are paid. All positive shares must be confirmed before recording.`}
                          </p>
                          <Button className="rounded-full" disabled={submitMutation.isPending || !allSharesPaid} onClick={() => submitAuthorized(proposal.id)}>
                            <PackageCheck className="mr-2 h-4 w-4" aria-hidden="true" />Record simulated order
                          </Button>
                        </div>
                      )}
                      {proposal.status === 'authorized' && (
                        <CrossmintCheckoutPanel
                          householdId={householdId}
                          proposal={proposal}
                          isAdmin={isAdmin}
                        />
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="mt-10">
              <div aria-labelledby="requests-heading">
                <div className="mb-4 flex items-center gap-2">
                  <Clock3 className="h-4 w-4 text-accent" aria-hidden="true" />
                  <h2 id="requests-heading" className="font-display text-2xl font-semibold">Request history</h2>
                </div>
                {data.requests.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">Requests will appear here with their status and requester.</p>
                ) : (
                  <ul className="space-y-3">
                    {data.requests.map((request) => (
                      <li key={request.id} data-testid={`agent-request-${request.id}`} className="rounded-2xl border border-border bg-card p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold">{statusLabel[request.status] ?? request.status}</span>
                          <time className="text-xs text-muted-foreground">{dateTime(request.createdAt)}</time>
                        </div>
                        <p className="mt-3 text-sm leading-relaxed">{request.originalText}</p>
                        {!!request.items.length && <ul className="mt-2 flex flex-wrap gap-1.5">{request.items.map((item, index) => <li key={`${item.name}-${index}`} className="rounded-full border border-border px-2.5 py-1 text-xs">{item.quantity} × {item.name} · {item.urgency}</li>)}</ul>}
                        {request.notes && <p className="mt-2 text-xs text-muted-foreground">{request.notes}</p>}
                        <p className="mt-3 text-xs text-muted-foreground">Submitted by {request.createdByName}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </>
        )}
    </div>
  );
}
