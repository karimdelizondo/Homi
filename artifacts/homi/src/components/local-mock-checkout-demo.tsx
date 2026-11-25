import { useState } from 'react';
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

export function LocalMockCheckoutDemo({ proposalId, proposal }: Props) {
  const [demo, setDemo] = useState(initialCrossmintLocalDemo);
  const [demoChoice, setDemoChoice] = useState('');

  return (
    <section
      className="mt-3 rounded-xl border border-primary/15 bg-background/60 p-3"
      aria-labelledby={`local-mock-checkout-heading-${proposalId}`}
      data-testid={`local-mock-checkout-${proposalId}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 id={`local-mock-checkout-heading-${proposalId}`} className="text-sm font-medium">
            Local mock checkout demo
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Runs only in this browser. No Crossmint or retailer request, quote, order, Stripe payment,
            inventory update, or expense is created.
          </p>
        </div>
        <span className="rounded-full bg-secondary px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-secondary-foreground">
          Mock only
        </span>
      </div>

      {proposal && (
        <p className="mt-2 text-xs text-muted-foreground">
          For this approved listing: {proposal.retailer} · {proposal.productTitle}. The proposal above
          retains its estimate and currency disclosures; this demo does not verify them.
        </p>
      )}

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
    </section>
  );
}
