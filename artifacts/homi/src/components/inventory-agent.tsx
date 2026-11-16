import { useState } from 'react';
import { ShoppingBag, Sparkles } from 'lucide-react';
import type { InventoryReview } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ProductOffersDialog, type ProductSearchItem } from '@/components/product-offers-paused-dialog';
import { useAuth } from '@/lib/auth';

export function InventoryAgent({ householdId }: { householdId: string }) {
  const { client } = useAuth();
  const [review, setReview] = useState<InventoryReview | null>(null);
  const [offerItem, setOfferItem] = useState<ProductSearchItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function runReview() {
    if (!client || busy) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Please sign in again to run the inventory review.');
      const response = await fetch(`/api/households/${encodeURIComponent(householdId)}/ai/inventory-review`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 429) throw new Error('Homi’s shared AI limit of 20 requests for today has been reached.');
        throw new Error(typeof payload?.error === 'string' ? payload.error : 'The inventory review could not be completed.');
      }
      setReview(payload as InventoryReview);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The inventory review could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-3xl border border-accent/20 bg-accent/5 p-5 sm:p-6" aria-labelledby="inventory-agent-title">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-accent/10 p-2.5 text-accent"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h2 id="inventory-agent-title" className="font-display text-xl font-semibold">AI inventory check</h2>
            <p className="mt-1 text-sm text-muted-foreground">Get explanations and careful restock timing from recent stock activity.</p>
          </div>
        </div>
        <Button onClick={runReview} disabled={busy || !householdId} className="rounded-full" data-testid="button-inventory-ai">
          <Sparkles className="mr-2 h-4 w-4" />{busy ? 'Checking stock…' : 'Run inventory check'}
        </Button>
      </div>
      {error && <p className="mt-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive" role="alert">{error}</p>}
      {review && (
        <div className="mt-5 border-t border-accent/15 pt-4" aria-live="polite">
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
                    Check local offer status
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
