export type CrossmintLocalDemoStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'awaiting_input'
  | 'payment_blocked'
  | 'cancelled';

export type CrossmintLocalDemo = {
  status: CrossmintLocalDemoStatus;
  selectedOption: string | null;
};

export const initialCrossmintLocalDemo: CrossmintLocalDemo = {
  status: 'idle',
  selectedOption: null,
};

/** Local-only state machine: deliberately has no fetch, API client, or storage. */
export function advanceCrossmintLocalDemo(
  state: CrossmintLocalDemo,
  selectedOption?: string,
): CrossmintLocalDemo {
  switch (state.status) {
    case 'idle':
    case 'cancelled':
      return { status: 'queued', selectedOption: null };
    case 'queued':
      return { status: 'running', selectedOption: null };
    case 'running':
      return { status: 'awaiting_input', selectedOption: null };
    case 'awaiting_input':
      if (!selectedOption || !['standard', 'pickup'].includes(selectedOption)) return state;
      return { status: 'payment_blocked', selectedOption };
    case 'payment_blocked':
      return state;
  }
}

export function cancelCrossmintLocalDemo(
  state: CrossmintLocalDemo,
): CrossmintLocalDemo {
  if (['queued', 'running', 'awaiting_input'].includes(state.status)) {
    return { status: 'cancelled', selectedOption: state.selectedOption };
  }
  return state;
}

export function crossmintLocalDemoLabel(status: CrossmintLocalDemoStatus): string {
  const labels: Record<CrossmintLocalDemoStatus, string> = {
    idle: 'Not started',
    queued: 'Simulated: queued',
    running: 'Simulated: running',
    awaiting_input: 'Simulated: safe choice needed',
    payment_blocked: 'Simulated: stopped at payment',
    cancelled: 'Simulated: cancelled',
  };
  return labels[status];
}
