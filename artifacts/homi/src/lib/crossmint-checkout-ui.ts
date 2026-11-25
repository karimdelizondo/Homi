import type { AgentCrossmintCheckoutStatus } from '@workspace/api-client-react';

export type CrossmintAvailability =
  | 'checking'
  | 'disabled'
  | 'setup-required'
  | 'not-started'
  | 'proposal-changed'
  | 'access-denied'
  | 'existing'
  | 'error';

type CheckoutUiInput = {
  isLoading: boolean;
  data?: unknown;
  error?: unknown;
};

type ApiErrorLike = {
  status?: number;
  data?: { code?: string } | null;
};

export function getCrossmintAvailability({
  isLoading,
  data,
  error,
}: CheckoutUiInput): CrossmintAvailability {
  if (data) return 'existing';
  if (isLoading && !error) return 'checking';

  const apiError = error as ApiErrorLike | undefined;
  const code = apiError?.data?.code;
  if (code === 'CROSSMINT_DISABLED' || code === 'CROSSMINT_NOT_CONFIGURED') {
    return 'disabled';
  }
  if (code === 'CROSSMINT_SETUP_REQUIRED') return 'setup-required';
  if (apiError?.status === 404) return 'not-started';
  if (apiError?.status === 409 || code === 'CROSSMINT_PROPOSAL_CHANGED') {
    return 'proposal-changed';
  }
  if (apiError?.status === 403) return 'access-denied';
  return error ? 'error' : 'checking';
}

const cancellableStatuses = new Set<AgentCrossmintCheckoutStatus>([
  'queued',
  'running',
  'awaiting_input',
]);

export function canStartCrossmintCheckout(input: {
  isAdmin: boolean;
  proposalStatus: string;
  availability: CrossmintAvailability;
  retailerCount: number;
  lineCount: number;
  isPending: boolean;
}): boolean {
  return input.isAdmin
    && input.proposalStatus === 'authorized'
    && input.availability === 'not-started'
    && input.retailerCount === 1
    && input.lineCount > 0
    && !input.isPending;
}

export function canCancelCrossmintCheckout(input: {
  isAdmin: boolean;
  runId: string | null | undefined;
  status: AgentCrossmintCheckoutStatus | undefined;
  isPending: boolean;
}): boolean {
  return input.isAdmin
    && Boolean(input.runId)
    && Boolean(input.status && cancellableStatuses.has(input.status))
    && !input.isPending;
}

export function crossmintActionErrorMessage(
  error: unknown,
  action: 'start' | 'cancel',
): string {
  const apiError = error as ApiErrorLike | undefined;
  const code = apiError?.data?.code;

  if (code === 'CROSSMINT_DISABLED') {
    return 'Crossmint retailer checkout is disabled for this app. No retailer session was started.';
  }
  if (code === 'CROSSMINT_SETUP_REQUIRED') {
    return 'Checkout storage is unavailable. Migration 019 needs review and approval; no new session was started.';
  }
  if (code === 'CROSSMINT_APPROVAL_REQUIRED' || code === 'CROSSMINT_PROPOSAL_CHANGED') {
    return 'The proposal approval is no longer current. Refresh and have an admin review the exact proposal again.';
  }
  if (code === 'CROSSMINT_ACCESS_DENIED' || apiError?.status === 403) {
    return 'Homi could not verify your household permissions. No action was completed.';
  }
  if (code === 'CROSSMINT_INVALID_INPUT') {
    return 'The saved proposal details are not valid for checkout. Review the proposal before trying again.';
  }
  if (code === 'CROSSMINT_ATTACH_REQUIRED') {
    return 'Crossmint may have started a run, but Homi could not save its run ID. Do not retry; refresh status and ask an admin to review.';
  }
  if (action === 'start') {
    return 'Homi could not confirm whether Crossmint started a session. Refresh the saved status before trying anything again; the proposal is protected against duplicate starts.';
  }
  return 'Homi could not confirm the cancellation result. Refresh the saved status before taking another action.';
}
