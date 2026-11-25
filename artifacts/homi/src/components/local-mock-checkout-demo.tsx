import { useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  advanceCrossmintLocalDemo,
  cancelCrossmintLocalDemo,
  crossmintLocalDemoLabel,
  initialCrossmintLocalDemo,
} from '@/lib/crossmint-local-demo';
import type { ApprovedPurchaseLocalDemoProposal } from '@/lib/approved-purchase-local-demo';

type Props = {
  proposalId: string;
  proposal?: Pick<ApprovedPurchaseLocalDemoProposal, 'productTitle' | 'retailer'>;
};

const DEMO_STAGES = [
  'Start demo',
  'Simulated checkout steps',
  'Delivery choice',
  'Payment boundary',
] as const;

export function LocalMockCheckoutDemo({ proposalId, proposal }: Props) {
  const [demo, setDemo] = useState(initialCrossmintLocalDemo);
  const [demoChoice, setDemoChoice] = useState('');
  const currentStage = demo.status === 'idle' || demo.status === 'cancelled'
    ? 0
    : demo.status === 'queued' || demo.status === 'running'
      ? 1
      : demo.status === 'awaiting_input'
        ? 2
        : 3;

  return (
    <section
      className="mt-5 rounded-2xl border border-primary/20 bg-gradient-to-br from-secondary/35 via-card to-accent/10 p-4 shadow-sm sm:p-5"
      aria-labelledby={`local-mock-checkout-heading-${proposalId}`}
      data-testid={`local-mock-checkout-${proposalId}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <span className="w-fit rounded-xl bg-primary/10 p-2.5 text-primary" aria-hidden="true">
          <ShoppingBag className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={`local-mock-checkout-heading-${proposalId}`} className="font-semibold">
              Local mock checkout demo
            </h4>
            <span className="rounded-full border border-primary/20 bg-background/75 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-primary">
              Browser only
            </span>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            This is a local demonstration, not a retailer checkout. It creates no Crossmint request,
            quote, order, Stripe payment, inventory update, or expense.
          </p>
        </div>
      </div>

      {proposal && (
        <p className="mt-3 rounded-xl border border-border/70 bg-background/60 px-3 py-2 text-sm text-foreground">
          For this approved listing: {proposal.retailer} · {proposal.productTitle}. The proposal above
          retains its estimate and currency disclosures; this demo does not verify them.
        </p>
      )}

      <p className="mt-4 rounded-xl border border-primary/15 bg-background/75 px-3 py-2.5 text-sm font-semibold text-foreground" role="status" aria-live="polite">
        {crossmintLocalDemoLabel(demo.status)}
      </p>

      <ol
        className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Local checkout demonstration stages"
      >
        {DEMO_STAGES.map((stage, index) => {
          const isPaymentBoundary = index === 3;
          const state = isPaymentBoundary
            ? demo.status === 'payment_blocked' ? 'stopped' : 'protected'
            : demo.status === 'payment_blocked' || index < currentStage
              ? 'complete'
              : index === currentStage ? 'current' : 'upcoming';
          const detail = state === 'stopped'
            ? 'Stopped before payment'
            : state === 'protected'
              ? 'Never executed'
              : state === 'complete'
                ? 'Completed in demo'
                : state === 'current'
                  ? index === 0
                    ? demo.status === 'cancelled' ? 'Cancelled · restart available' : 'Ready to start'
                    : demo.status === 'queued' || demo.status === 'running'
                      ? crossmintLocalDemoLabel(demo.status)
                      : index === 2
                        ? 'Choose an option'
                        : 'Current step'
                  : 'Not started';
          const statusClass = state === 'current'
            ? 'bg-primary text-primary-foreground'
            : state === 'complete'
              ? 'bg-primary/10 text-primary'
              : state === 'stopped'
                ? 'bg-accent/25 text-foreground'
                : 'bg-muted text-muted-foreground';
          return (
            <li
              key={stage}
              className="flex min-w-0 items-start gap-2.5 rounded-xl border border-border/70 bg-background/70 p-3"
              aria-current={state === 'current' || state === 'stopped' ? 'step' : undefined}
            >
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${statusClass}`}>
                {index + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{stage}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {demo.status === 'awaiting_input' && (
        <fieldset className="mt-4 rounded-xl border border-border bg-background/75 p-3">
          <legend className="text-xs font-medium">Simulated delivery choice — not sent to a retailer</legend>
          <div className="mt-1 flex flex-wrap gap-3 text-sm">
            {[
              { value: 'standard', label: 'Standard' },
              { value: 'pickup', label: 'Pickup' },
            ].map((option) => (
              <label key={option.value} className="inline-flex min-h-10 items-center gap-2">
                <input
                  type="radio"
                  name={`local-checkout-demo-${proposalId}`}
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
        <p className="mt-3 rounded-xl border border-amber-700/25 bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
          Mock payment prompt withheld. No price or merchant confirmation was generated.
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2 border-t border-border/70 pt-3">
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
    </section>
  );
}
