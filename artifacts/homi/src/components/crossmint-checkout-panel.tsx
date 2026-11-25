import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  ShoppingBag,
  Store,
  X,
  XCircle,
} from 'lucide-react';
import {
  getGetAgentCrossmintCheckoutQueryKey,
  useGetAgentCrossmintReadiness,
  useCancelAgentCrossmintCheckout,
  useGetAgentCrossmintCheckout,
  useRespondToAgentCrossmintQuestion,
  type AgentProposal,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { errMsg } from '@/lib/util';
import {
  canCancelCrossmintCheckout,
  crossmintActionErrorMessage,
  crossmintSafetyOutcomeMessage,
  getCrossmintAvailability,
} from '@/lib/crossmint-checkout-ui';
import {
  advanceCrossmintLocalDemo,
  cancelCrossmintLocalDemo,
  crossmintLocalDemoLabel,
  initialCrossmintLocalDemo,
} from '@/lib/crossmint-local-demo';

const cad = (cents: number) => new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
}).format(cents / 100);

type Props = {
  householdId: string;
  proposal: AgentProposal;
  isAdmin: boolean;
};

export function CrossmintCheckoutPanel({ householdId, proposal, isAdmin }: Props) {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [demo, setDemo] = useState(initialCrossmintLocalDemo);
  const [demoChoice, setDemoChoice] = useState('');
  const [answerChoice, setAnswerChoice] = useState('');
  const [polls, setPolls] = useState(0);
  const pendingMessageIds = useRef(new Map<string, string>());
  const polledRunId = useRef<string | null>(null);
  const eligible = proposal.status === 'authorized' && !!householdId;
  const readinessQuery = useGetAgentCrossmintReadiness(
    householdId,
    { query: { enabled: !!householdId, retry: false, staleTime: 15_000 } },
  );
  const checkoutQuery = useGetAgentCrossmintCheckout(
    householdId,
    proposal.id,
    {
      query: {
        enabled: eligible,
        queryKey: getGetAgentCrossmintCheckoutQueryKey(householdId, proposal.id),
        retry: false,
        refetchOnWindowFocus: true,
      },
    },
  );
  const cancelCheckout = useCancelAgentCrossmintCheckout();
  const respond = useRespondToAgentCrossmintQuestion();
  const availability = getCrossmintAvailability({
    isLoading: checkoutQuery.isLoading,
    data: checkoutQuery.data,
    error: checkoutQuery.error,
  });
  const queryKey = getGetAgentCrossmintCheckoutQueryKey(householdId, proposal.id);
  const retailers = [...new Set(proposal.lines.map((line) => line.retailer.trim()).filter(Boolean))];
  const retailer = retailers.length === 1
    ? retailers[0]
    : retailers.length > 1
      ? 'Multiple retailers'
      : 'Retailer not specified';
  const canCancel = canCancelCrossmintCheckout({
    isAdmin,
    runId: checkoutQuery.data?.runId,
    status: checkoutQuery.data?.status,
    isPending: cancelCheckout.isPending,
  });

  const refreshAfterActionError = (error: unknown) => {
    setActionError(crossmintActionErrorMessage(error, 'cancel'));
    void checkoutQuery.refetch();
  };

  const cancel = () => {
    if (!canCancel) return;
    setActionError(null);
    cancelCheckout.mutate(
      { householdId, proposalId: proposal.id },
      {
        onSuccess: async (result) => {
          queryClient.setQueryData(queryKey, result);
          await queryClient.invalidateQueries({ queryKey });
        },
        onError: refreshAfterActionError,
      },
    );
  };

  const checkout = checkoutQuery.data;
  const statusError = checkoutQuery.error;
  const isDisabled = availability === 'disabled';
  const needsSetup = availability === 'setup-required';
  const readiness = readinessQuery.data;
  const safeQuestion = checkout?.safeQuestion ?? null;
  const responsePending = respond.isPending;
  const canAnswer = isAdmin
    && Boolean(safeQuestion)
    && Boolean(readiness?.enabled && readiness.migration019Available && readiness.cartOnlyGateOpen)
    && !responsePending;

  useEffect(() => {
    if (!safeQuestion) {
      setAnswerChoice('');
    }
  }, [safeQuestion?.requestId]);

  useEffect(() => {
    if (checkout?.runId && checkout.runId !== polledRunId.current) {
      polledRunId.current = checkout.runId;
      setPolls(0);
    }
  }, [checkout?.runId]);

  useEffect(() => {
    const active = checkout?.runId
      && ['queued', 'running', 'awaiting_input'].includes(checkout.status);
    if (
      !active
      || !readiness?.enabled
      || !readiness.migration019Available
      || polls >= 15
    ) return;

    const timer = window.setTimeout(async () => {
      if (document.visibilityState !== 'visible') return;
      setPolls((current) => current + 1);
      await checkoutQuery.refetch();
    }, 2_000);
    return () => window.clearTimeout(timer);
  }, [
    checkout?.runId,
    checkout?.status,
    checkoutQuery.dataUpdatedAt,
    checkoutQuery.refetch,
    polls,
    readiness?.enabled,
    readiness?.migration019Available,
  ]);

  const respondToQuestion = () => {
    if (!canAnswer || !safeQuestion || !answerChoice) return;
    const storageKey = `homi-crossmint-response:${householdId}:${proposal.id}:${safeQuestion.requestId}:${safeQuestion.field.key}:${answerChoice}`;
    let messageId = pendingMessageIds.current.get(storageKey);
    if (!messageId) {
      try {
        messageId = window.sessionStorage.getItem(storageKey) ?? undefined;
      } catch {
        messageId = undefined;
      }
    }
    messageId ??= crypto.randomUUID();
    pendingMessageIds.current.set(storageKey, messageId);
    try {
      window.sessionStorage.setItem(storageKey, messageId);
    } catch {
      // Keep the request ID stable for in-page retries when storage is unavailable.
    }
    setActionError(null);
    respond.mutate(
      {
        householdId,
        proposalId: proposal.id,
        data: {
          requestId: safeQuestion.requestId,
          messageId,
          answerField: safeQuestion.field.key,
          answer: answerChoice,
        },
      },
      {
        onSuccess: async (result) => {
          pendingMessageIds.current.delete(storageKey);
          try {
            window.sessionStorage.removeItem(storageKey);
          } catch {
            // No action needed; the server enforces same-answer retry IDs.
          }
          queryClient.setQueryData(queryKey, result);
          setPolls(0);
          await queryClient.invalidateQueries({ queryKey });
        },
        onError: (error) => {
          setActionError(crossmintActionErrorMessage(error, 'respond'));
        },
      },
    );
  };

  return (
    <section
      className="mt-5 rounded-2xl border border-primary/15 bg-gradient-to-br from-secondary/80 via-card to-accent/10 p-4 sm:p-5"
      aria-labelledby={`crossmint-heading-${proposal.id}`}
      data-testid={`crossmint-checkout-${proposal.id}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <span className="rounded-xl bg-primary/10 p-2.5 text-primary" aria-hidden="true">
          <ShoppingBag className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={`crossmint-heading-${proposal.id}`} className="font-semibold">Retailer checkout · Crossmint</h4>
            <span className="rounded-full border border-primary/20 bg-background/75 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
              Separate from Stripe Test Mode
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Homi can display checkout status and, only after future safety gates pass, answer a verified non-sensitive choice. Payment requests are never answered; provider status never updates Homi inventory, expenses, or Stripe records.
          </p>
        </div>
      </div>

      <p className="mt-3 rounded-xl border border-amber-700/20 bg-amber-50/70 px-3 py-2.5 text-xs leading-relaxed text-amber-950">
        New Crossmint runs are blocked. Crossmint defines “succeeded” as a confirmed retailer purchase. Homi cannot yet verify the proposal’s retailer price/currency provenance or guarantee cart-only behavior. Payment requests are never answered.
      </p>

      <div className="mt-3 rounded-xl border border-border/70 bg-background/65 p-3" aria-label="Crossmint readiness">
        <div className="flex items-start gap-2">
          {readinessQuery.isLoading
            ? <LoaderCircle className="mt-0.5 h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
            : readiness?.liveModeAvailable
              ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" />
              : <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-700" aria-hidden="true" />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Readiness · live checkout unavailable</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              This check reads Homi configuration and database availability only; it does not contact Crossmint.
            </p>
          </div>
        </div>
        {readiness && (
          <>
            <ul className="mt-3 grid gap-1.5 text-xs text-muted-foreground sm:grid-cols-2">
              <li>Server key: {readiness.apiKeyAvailable ? 'configured' : 'not configured'}</li>
              <li>Live feature flag: {readiness.enabled ? 'enabled' : 'disabled'}</li>
              <li>Migration 019: {readiness.migration019Available ? 'available' : 'not installed'}</li>
              <li>Cart-only safety gate: {readiness.cartOnlyGateOpen ? 'verified' : 'closed'}</li>
              <li>Proposal price/currency provenance: {readiness.proposalPriceCurrencyVerified ? 'verified' : 'not verified'}</li>
            </ul>
            <details className="mt-2 text-xs text-muted-foreground">
              <summary className="cursor-pointer font-medium text-foreground">
                Server scopes to verify before a later pilot
              </summary>
              <ul className="mt-1 list-inside list-disc space-y-0.5">
                {readiness.requiredServerScopes.map((scope) => <li key={scope}>{scope}</li>)}
                {readiness.optionalServerScopes.map((scope) => <li key={scope}>{scope}</li>)}
              </ul>
              <p className="mt-2">Browser profiles are not created or used by this implementation.</p>
            </details>
          </>
        )}
        {readinessQuery.isError && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            Homi could not verify readiness. No Crossmint call was made.
          </p>
        )}
      </div>

      <div className="mt-3 rounded-xl border border-primary/15 bg-background/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">Local mock checkout demo</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Runs only in this browser. No Crossmint request, retailer quote, order, inventory update, expense, or payment is created.
            </p>
          </div>
          <span className="rounded-full bg-secondary px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-secondary-foreground">
            Mock only
          </span>
        </div>
        <p className="mt-2 text-sm" role="status" aria-live="polite">
          {crossmintLocalDemoLabel(demo.status)}
        </p>
        {demo.status === 'awaiting_input' && (
          <fieldset className="mt-2">
            <legend className="text-xs font-medium">Simulated delivery choice — not sent to a retailer</legend>
            <div className="mt-1 flex flex-wrap gap-3 text-sm">
              {[
                { value: 'standard', label: 'Standard' },
                { value: 'pickup', label: 'Pickup' },
              ].map((option) => (
                <label key={option.value} className="inline-flex min-h-10 items-center gap-2">
                  <input
                    type="radio"
                    name={`crossmint-demo-${proposal.id}`}
                    value={option.value}
                    checked={demoChoice === option.value}
                    onChange={() => setDemoChoice(option.value)}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {demo.status === 'payment_blocked' && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950">
            Mock payment prompt withheld. No price or merchant confirmation was generated.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {(demo.status === 'idle' || demo.status === 'cancelled' || demo.status === 'payment_blocked') && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setDemo(advanceCrossmintLocalDemo(demo));
                setDemoChoice('');
              }}
            >
              {demo.status === 'idle' ? 'Start local demo' : 'Restart local demo'}
            </Button>
          )}
          {(demo.status === 'queued' || demo.status === 'running') && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDemo(advanceCrossmintLocalDemo(demo))}
            >
              Advance simulated step
            </Button>
          )}
          {demo.status === 'awaiting_input' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!demoChoice}
              onClick={() => setDemo(advanceCrossmintLocalDemo(demo, demoChoice))}
            >
              Submit simulated choice
            </Button>
          )}
          {['queued', 'running', 'awaiting_input'].includes(demo.status) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setDemo(cancelCrossmintLocalDemo(demo))}
            >
              Stop demo
            </Button>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-3 rounded-xl border border-border/70 bg-background/55 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Store className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            {retailer}
          </p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {proposal.lines.map((line) => (
              <li key={line.id} className="flex flex-wrap justify-between gap-x-3">
                <span>{line.quantity} × {line.brand} {line.name} · {line.size}</span>
                <span className="font-mono text-xs text-muted-foreground">{cad(line.totalCents)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            Proposal estimate only · confirm current retailer pricing and availability. Product links are not proof of stock or delivery.
          </p>
        </div>
        <div className="sm:text-right">
          <p className="text-xs text-muted-foreground">Estimated proposal total</p>
          <p className="font-mono text-lg font-semibold">{cad(proposal.totalCents)}</p>
          <p className="text-xs text-muted-foreground">CAD</p>
        </div>
      </div>

      {checkout?.paymentRequest && (
        <div className="mt-3 rounded-xl border border-amber-700/25 bg-amber-50/75 p-3 text-sm text-amber-950" role="status">
          <p className="font-semibold">Payment request — Homi will not authorize or submit it</p>
          {checkout.paymentRequest.safeToDisplay ? (
            <p className="mt-1">
              Crossmint reports an exact {checkout.paymentRequest.currency} total of{' '}
              <span className="font-mono font-semibold">{checkout.paymentRequest.amount} {checkout.paymentRequest.currency}</span>
              {checkout.paymentRequest.merchantName ? ` at ${checkout.paymentRequest.merchantName}` : ''}.
              This is a provider request, not a payment or order confirmation.
            </p>
          ) : (
            <p className="mt-1">
              Homi could not verify the exact total, currency, or approved merchant.{' '}
              {checkout.paymentRequest.blockedReason ?? 'Do not continue.'}
            </p>
          )}
          <p className="mt-1 text-xs">Payment submission is not implemented. Cancel the provider run if one exists.</p>
        </div>
      )}

      {safeQuestion && (
        <fieldset className="mt-3 rounded-xl border border-border/70 bg-background/60 p-3">
          <legend className="px-1 text-sm font-medium">Retailer question · safe choice only</legend>
          <p className="mt-1 text-sm">{safeQuestion.question}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {safeQuestion.field.label} · Homi rejects text, protected fields, payment, and ambiguous requests.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {safeQuestion.field.options.map((option, index) => (
              <label key={`${option.value}-${index}`} className="inline-flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`crossmint-question-${proposal.id}-${safeQuestion.requestId}`}
                  value={option.value}
                  disabled={option.disabled || !canAnswer}
                  checked={answerChoice === option.value}
                  onChange={() => setAnswerChoice(option.value)}
                />
                {option.label}
              </label>
            ))}
          </div>
          {!readiness?.cartOnlyGateOpen && (
            <p className="mt-2 text-xs text-muted-foreground">
              Safe answers remain blocked until cart-only behavior is independently verified.
            </p>
          )}
          <Button
            type="button"
            size="sm"
            className="mt-2 rounded-full"
            disabled={!canAnswer || !answerChoice}
            onClick={respondToQuestion}
          >
            {responsePending
              ? <><LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />Sending choice…</>
              : 'Send safe choice'}
          </Button>
        </fieldset>
      )}

      {checkout?.actionBlockedReason && (
        <p className="mt-2 text-xs text-amber-900" role="status">{checkout.actionBlockedReason}</p>
      )}

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="mr-auto min-w-0 text-sm" aria-live="polite" role="status">
          {availability === 'checking' && (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              Checking saved Crossmint status…
            </span>
          )}
          {availability === 'not-started' && (
            <span className="text-muted-foreground">
              No Crossmint session has been started. Homi will not create one until cart-only behavior can be enforced.
            </span>
          )}
          {checkout && (
            <span>
              <span className="font-medium">Provider status: </span>
              {checkout.status.replaceAll('_', ' ')}
              <span className="mt-1 block">{crossmintSafetyOutcomeMessage(checkout.safetyOutcome ?? 'uncertain')}</span>
              {polls >= 15 && ['queued', 'running', 'awaiting_input'].includes(checkout.status) && (
                <span className="mt-1 block text-xs text-muted-foreground">
                  Automatic status checks paused after 30 seconds. Refresh manually to continue.
                </span>
              )}
            </span>
          )}
          {isDisabled && (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Crossmint is disabled. No new retailer session can be started.
            </span>
          )}
          {needsSetup && (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Checkout storage is unavailable. Migration 019 needs review and approval; no session was started.
            </span>
          )}
          {availability === 'proposal-changed' && (
            <span className="inline-flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Proposal approval changed. Review and authorize the exact proposal again.
            </span>
          )}
          {availability === 'access-denied' && (
            <span className="text-destructive">Your household access could not be confirmed.</span>
          )}
          {availability === 'error' && (
            <span className="text-destructive">
              {errMsg(statusError)} Use Refresh status before taking another action.
            </span>
          )}
          {availability === 'existing' && checkout?.safetyOutcome === 'reservation_unconfirmed' && (
            <span className="mt-1 block text-destructive">
              Homi has a checkout reservation but no confirmed run ID. Do not retry; ask an administrator to review it.
            </span>
          )}
          {actionError && (
            <span className="mt-1 block text-destructive" role="alert">{actionError}</span>
          )}
        </div>

        {checkout && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={checkoutQuery.isFetching}
            onClick={() => {
              setActionError(null);
              void checkoutQuery.refetch();
            }}
          >
            <RefreshCw className={`mr-2 h-3.5 w-3.5 ${checkoutQuery.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh status
          </Button>
        )}
        {canCancel && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={!canCancel}
            onClick={cancel}
          >
            {cancelCheckout.isPending
              ? <><LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />Cancelling…</>
              : <><X className="mr-2 h-4 w-4" aria-hidden="true" />Cancel checkout session</>}
          </Button>
        )}
        {!isAdmin && availability === 'not-started' && (
          <span className="text-xs text-muted-foreground">Crossmint creation is blocked. Only a household admin can cancel an existing session.</span>
        )}
        {(availability === 'error' || availability === 'setup-required' || availability === 'disabled') && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={checkoutQuery.isFetching}
            onClick={() => {
              setActionError(null);
              void checkoutQuery.refetch();
            }}
          >
            <RefreshCw className={`mr-2 h-3.5 w-3.5 ${checkoutQuery.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            Check again
          </Button>
        )}
      </div>
    </section>
  );
}
