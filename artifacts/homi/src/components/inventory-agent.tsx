import { useRef, useState } from 'react';
import { ShoppingBag, Sparkles } from 'lucide-react';
import { runInventoryReview, type InventoryReview } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ProductOffersDialog, type ProductSearchItem } from '@/components/product-offers-dialog';
import { useAuth } from '@/lib/auth';
import { playSound } from '@/lib/sound-effects';

export function InventoryAgent({ householdId }: { householdId: string }) {
  const { client, session } = useAuth();
  const [review, setReview] = useState<InventoryReview | null>(null);
  const [offerItem, setOfferItem] = useState<ProductSearchItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reviewRun = useRef(0);

  async function runReview() {
    if (!client || busy) return;
    const runId = ++reviewRun.current;
    setBusy(true);
    setError('');
    try {
      const result = await runInventoryReview(householdId);
      setReview(result);
      playSound('ai-complete', session?.user.id ?? null, { eventKey: `inventory-review:${householdId}:${runId}` });
    } catch (e) {
      const apiError = e as { status?: number; data?: { error?: unknown }; message?: string };
      playSound('error', session?.user.id ?? null, { eventKey: `inventory-review-error:${householdId}:${runId}` });
      if (apiError.status === 429) {
        setError('Homi’s shared AI limit of 20 requests for today has been reached.');
      } else if (typeof apiError.data?.error === 'string') {
        setError(apiError.data.error);
      } else {
        setError(e instanceof Error ? e.message : 'The inventory review could not be completed.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-3xl border border-accent/20 bg-accent/5 p-5 sm:p-6" aria-labelledby="inventory-agent-title">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
           <span className={`rounded-xl bg-accent/10 p-2.5 text-accent ${busy ? 'animate-pulse' : ''}`}><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h2 id="inventory-agent-title" className="font-display text-xl font-semibold">AI inventory check</h2>
            <p className="mt-1 text-sm text-muted-foreground">Get explanations and careful restock timing from recent stock activity.</p>
          </div>
        </div>
        <Button onClick={runReview} disabled={busy || !householdId} className="min-h-10 rounded-full px-4" aria-busy={busy} data-testid="button-inventory-ai">
          <Sparkles className={`mr-2 h-4 w-4 ${busy ? 'animate-pulse' : ''}`} aria-hidden="true" />{busy ? 'Checking stock…' : 'Check my shelf'}
        </Button>
      </div>
      {busy && <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
        Checking your shelf and preparing recommendations
        <span className="flex gap-1" aria-hidden="true">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary [animation-delay:150ms]" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary [animation-delay:300ms]" />
        </span>
      </p>}
      {error && <p className="mt-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {review && (
        <div className="mt-5 border-t border-accent/15 pt-4" aria-live="polite" aria-busy={busy}>
          {review.recommendations.length === 0
            ? <p className="text-sm">Nothing is currently at or below its low-stock threshold.</p>
            : <ul className="grid gap-3 sm:grid-cols-2">
              {review.recommendations.map(item => (
                <li key={item.itemId} className="rounded-2xl border border-border/70 bg-background/80 p-4">
                  <h3 className="font-medium">{item.itemName}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    On hand: {item.currentQuantity} {item.unit} · Low-stock threshold: {item.lowThreshold} {item.unit}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{item.explanation}</p>
                  <div className="mt-3 space-y-1 text-sm">
                    <p>{item.recommendedAdd === null
                      ? 'Suggested quantity: not enough recent usage data'
                      : `Suggested to add: ${item.recommendedAdd} ${item.unit}`}</p>
                    <p>{item.reorderWithinDays === null
                      ? 'Replenishment timing: not enough evidence'
                      : `Replenish within ${item.reorderWithinDays} days`}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3 rounded-full"
                    onClick={() => setOfferItem({
                      id: item.itemId,
                      name: item.itemName,
                      unit: item.unit,
                      quantity: item.currentQuantity,
                      lowThreshold: item.lowThreshold,
                      suggestedAdd: item.recommendedAdd,
                    })}
                  >
                    <ShoppingBag className="mr-2 h-4 w-4" aria-hidden="true" />
                    Compare retailer listings
                  </Button>
                </li>
              ))}
            </ul>}
          <p className="mt-3 text-xs text-muted-foreground">
            {review.remainingRequestsToday} AI requests remain today. Recommendations do not place orders.
          </p>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Only item names, categories, quantities, units, thresholds, and recent aggregate usage are sent to Gemini. Google may use Free-tier requests to improve its products.</p>
      {offerItem && (
        <ProductOffersDialog
          key={offerItem.id}
          householdId={householdId}
          item={offerItem}
          onClose={() => setOfferItem(null)}
        />
      )}
    </section>
  );
}
