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
  useCreateAgentCrossmintCheckout,
  type AgentProposal,
  type AgentCrossmintCheckoutStatus,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { errMsg } from '@/lib/util';
import {
  canCancelCrossmintCheckout,
  canStartCrossmintCheckout,
  crossmintActionErrorMessage,
  getCrossmintAvailability,
} from '@/lib/crossmint-checkout-ui';

const cad = (cents: number) => new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
}).format(cents / 100);

const statusCopy: Record<AgentCrossmintCheckoutStatus, string> = {
  starting: 'Start reserved · waiting for a confirmed Crossmint run',
  queued: 'Queued for retailer cart preparation',
  running: 'Retailer cart preparation in progress',
  awaiting_input: 'Crossmint needs a next step',
  cancel_requested: 'Cancellation requested',
  succeeded: 'Crossmint reported the cart-preparation task complete',
  blocked: 'Crossmint could not continue',
  failed: 'Cart preparation failed · no Homi purchase was recorded',
  cancelled: 'Checkout session cancelled',
};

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
  const createCheckout = useCreateAgentCrossmintCheckout();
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
  const canStart = canStartCrossmintCheckout({
    isAdmin,
    proposalStatus: proposal.status,
    availability,
    retailerCount: retailers.length,
    lineCount: proposal.lines.length,
    isPending: createCheckout.isPending || cancelCheckout.isPending,
  });
  const canCancel = canCancelCrossmintCheckout({
    isAdmin,
    runId: checkoutQuery.data?.runId,
    status: checkoutQuery.data?.status,
    isPending: createCheckout.isPending || cancelCheckout.isPending,
  });

  const refreshAfterActionError = (error: unknown, action: 'start' | 'cancel') => {
    setActionError(crossmintActionErrorMessage(error, action));
    void checkoutQuery.refetch();
  };

  const start = () => {
    if (!canStart) return;
    setActionError(null);
    createCheckout.mutate(
      { householdId, proposalId: proposal.id },
      {
        onSuccess: async (result) => {
          queryClient.setQueryData(queryKey, result);
          await queryClient.invalidateQueries({ queryKey });
        },
        onError: (error) => {
          refreshAfterActionError(error, 'start');
        },
      },
    );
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
        onError: (error) => refreshAfterActionError(error, 'cancel'),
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
            Admin-only. Homi instructs Crossmint to stop before payment. A session status does not verify a retailer order or payment, and this flow does not record a Homi simulated purchase.
          </p>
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
            Estimate only · confirm current retailer pricing and availability. Product links are not proof of stock or delivery. A completed task is not a purchase receipt.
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
              {retailers.length === 1 && proposal.lines.length > 0
                ? 'No Crossmint retailer session has been started.'
                : 'This proposal needs items from one named retailer before a session can start.'}
            </span>
          )}
          {checkout && (
            <span>
              <span className="font-medium">Status: </span>
              {statusCopy[checkout.status] ?? checkout.status.replaceAll('_', ' ')}
            </span>
          )}
          {isDisabled && (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Crossmint checkout is disabled. No retailer session was started.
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
          {availability === 'existing' && checkout?.status === 'starting' && !checkout.runId && (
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
        {canStart && (
          <Button
            type="button"
            size="sm"
            className="rounded-full"
            disabled={!canStart}
            onClick={start}
          >
            {createCheckout.isPending
              ? <><LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />Starting…</>
              : 'Start retailer checkout session'}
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
          <span className="text-xs text-muted-foreground">Only a household admin can start or cancel retailer checkout.</span>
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
