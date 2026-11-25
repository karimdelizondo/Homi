import type {
  AgentCrossmintCheckoutSafetyOutcome,
  AgentCrossmintCheckoutStatus,
} from '@workspace/api-client-react';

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
  action: 'start' | 'cancel' | 'respond',
): string {
  const apiError = error as ApiErrorLike | undefined;
  const code = apiError?.data?.code;

  if (code === 'CROSSMINT_DISABLED') {
    return 'Crossmint retailer checkout is disabled for this app. No retailer session was started.';
  }
  if (code === 'CROSSMINT_CART_ONLY_UNSAFE') {
    return 'Homi blocks new Crossmint runs because it cannot guarantee cart-only behavior. No session was started.';
  }
  if (code === 'CROSSMINT_PRICE_CURRENCY_UNVERIFIED') {
    return 'Homi blocks checkout because the proposal price and currency are not verified against the retailer. No session was started.';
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
  if (code === 'CROSSMINT_INPUT_UNSAFE' || code === 'CROSSMINT_PAYMENT_BLOCKED') {
    return 'Homi refused this retailer request because it may involve private information or payment. No answer was sent.';
  }
  if (code === 'CROSSMINT_INPUT_IN_PROGRESS') {
    return 'This answer is already being sent. Refresh status before retrying.';
  }
  if (code === 'CROSSMINT_INPUT_UNCERTAIN') {
    return 'Crossmint may have accepted the answer, but Homi could not confirm it. Reuse the same answer ID; do not submit a different answer.';
  }
  if (code === 'CROSSMINT_REQUEST_STALE') {
    return 'That retailer request is no longer current. Refresh status before continuing.';
  }
  if (action === 'respond') {
    return 'Homi could not confirm this safe choice. Reuse the same selection and refresh status before retrying.';
  }
  if (code === 'CROSSMINT_ATTACH_REQUIRED') {
    return 'Crossmint may have started a run, but Homi could not save its run ID. Do not retry; refresh status and ask an admin to review.';
  }
  if (action === 'start') {
    return 'Homi could not confirm whether Crossmint started a session. Refresh the saved status before trying anything again; the proposal is protected against duplicate starts.';
  }
  return 'Homi could not confirm the cancellation result. Refresh the saved status before taking another action.';
}

const safetyOutcomeMessages: Record<AgentCrossmintCheckoutSafetyOutcome, string> = {
  reservation_unconfirmed: 'A Crossmint reservation exists without a confirmed run ID. Do not retry; ask an administrator to review it.',
  in_progress: 'Crossmint is still working. A cart has not been confirmed and no Homi records have changed.',
  input_required: 'Crossmint requested input. Homi only permits verified non-sensitive multiple-choice answers; payment and protected requests are blocked.',
  payment_blocked: 'A CAD payment request was detected, but Homi will not submit or authorize it.',
  currency_unverified: 'The payment currency could not be verified. Homi will not continue.',
  currency_mismatch: 'The payment request is not in CAD. Homi blocks it; the CAD estimate cannot limit another currency.',
  purchase_reported: 'Crossmint reports the merchant confirmed a purchase. Check the retailer receipt or order; Homi inventory, expenses, and payment records remain unchanged.',
  blocked: 'Crossmint reports that it stopped safely before completing the purchase.',
  failed: 'Crossmint reports failure. Check the retailer order state before retrying; Homi records were not updated.',
  uncertain: 'Crossmint could not confirm the outcome. Do not retry until the retailer order state is checked.',
  cancel_requested: 'Cancellation was requested but is not confirmed. Refresh status; do not assume the retailer order was cancelled.',
  cancelled: 'Crossmint reports this checkout was cancelled.',
};

export function crossmintSafetyOutcomeMessage(
  outcome: AgentCrossmintCheckoutSafetyOutcome,
): string {
  return safetyOutcomeMessages[outcome];
}
