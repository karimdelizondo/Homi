import { useState } from 'react';
import {
  AlertTriangle,
  LoaderCircle,
  RefreshCw,
  ShoppingBag,
  Store,
  X,
  XCircle,
} from 'lucide-react';
import {
  getGetAgentCrossmintCheckoutQueryKey,
  useCancelAgentCrossmintCheckout,
  useGetAgentCrossmintCheckout,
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
  const eligible = proposal.status === 'authorized' && !!householdId;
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
  const hasError = availability === 'error' || availability === 'access-denied' || availability === 'proposal-changed';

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
            Crossmint status is read-only in Homi. Homi does not answer retailer requests or update its inventory, expenses, or payment records from provider status.
          </p>
        </div>
      </div>

      <p className="mt-3 rounded-xl border border-amber-700/20 bg-amber-50/70 px-3 py-2.5 text-xs leading-relaxed text-amber-950">
        New Crossmint runs are blocked. Crossmint defines “succeeded” as a confirmed retailer purchase, and payment requests need a separate response. A CAD limit cannot protect a charge in another currency, and Homi has no verified cart-only continuation.
      </p>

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
