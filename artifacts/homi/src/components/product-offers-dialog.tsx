import { useSearchProductOffers } from '@workspace/api-client-react';
import { ExternalLink, Search, ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { errMsg } from '@/lib/util';

export type ProductSearchItem = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  lowThreshold: number;
  suggestedAdd?: number | null;
};

export function ProductOffersDialog({
  householdId,
  item,
  onClose,
}: {
  householdId: string;
  item: ProductSearchItem;
  onClose: () => void;
}) {
  const search = useSearchProductOffers();
  const result = search.data;
  const searchesRemaining = result?.searchesRemainingThisMonth;
  const searchedAt = result ? new Date(result.searchedAt).toLocaleString() : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-3xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-2xl">
            <ShoppingBag className="h-5 w-5 text-accent" aria-hidden="true" />
            Compare retailer offers
          </DialogTitle>
          <DialogDescription>
            Search Calgary-localized Canadian listings for {item.name}. Homi removes unrelated and incomplete results before showing offers.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 rounded-2xl bg-secondary/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <p className="font-medium">{item.name}</p>
            <p className="text-muted-foreground">{item.quantity} {item.unit} on the shelf · low at {item.lowThreshold} {item.unit}</p>
            {item.suggestedAdd !== undefined && (
              <p className="mt-1 text-accent">
                {item.suggestedAdd === null
                  ? 'Gemini could not estimate a restock quantity from recent usage.'
                  : `Gemini suggested adding ${item.suggestedAdd} ${item.unit}.`}
              </p>
            )}
          </div>
          <Button
            type="button"
            className="shrink-0 rounded-full"
            disabled={search.isPending || searchesRemaining === 0}
            onClick={() => search.mutate({ householdId, itemId: item.id })}
          >
            <Search className="mr-2 h-4 w-4" />
            {search.isPending ? 'Searching offers…' : result ? 'Refresh offers' : 'Search offers'}
          </Button>
        </div>

        {search.error && (
          <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
            {errMsg(search.error)}
          </p>
        )}

        {result && (
          <div className="space-y-4" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Search: {result.query}</span>
              <span>Retrieved {searchedAt}</span>
              <span>{result.searchesRemainingThisMonth} of 100 monthly Homi searches remain</span>
            </div>

            {result.offers.length === 0 ? (
              <p data-testid="status-offers-empty" className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                No relevant, comparable offers were returned. Homi omits unrelated or incomplete listings and does not substitute mock prices.
              </p>
            ) : (
              <ol className="grid gap-3 sm:grid-cols-2">
                {result.offers.map((offer, index) => (
                  <li key={`${offer.id}-${index}`} data-testid={`card-product-offer-${offer.id}`} className="flex flex-col rounded-2xl border border-border bg-card p-4">
                    <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground">
                      Product listing {index + 1}
                    </p>
                    <h3 className="mt-1 font-medium">{offer.title}</h3>
                    <p className="mt-2 text-sm text-muted-foreground">{offer.retailer}</p>
                    <p className="mt-3 text-lg font-semibold">
                      {offer.listedPrice}
                    </p>
                    {offer.packageQuantity && offer.packageUnit ? (
                      <>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Listed package price for {offer.packageQuantity} {offer.packageUnit}
                        </p>
                        {offer.calculatedUnitPrice && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Calculated from listed price: {offer.calculatedUnitPrice} per {offer.packageUnit.replace(/s$/, '')}
                          </p>
                        )}
                      </>
                    ) : offer.packDetails ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Pack details: {offer.packDetails}. Unit price not calculated because a countable quantity was not confirmed.
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">Package quantity was not supplied clearly; unit price is unavailable.</p>
                    )}
                    {offer.availability && (
                      <p className="mt-2 text-xs text-muted-foreground">Provider-reported availability: {offer.availability}</p>
                    )}
                    {offer.providerDetails.length > 0 && (
                      <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                        {offer.providerDetails.map((detail, detailIndex) => <li key={detailIndex}>{detail}</li>)}
                      </ul>
                    )}
                    {offer.productUrl && (
                      <a
                        className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-medium text-accent hover:underline"
                        href={offer.productUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {offer.productUrlType === 'google_shopping' ? 'View listing and retailer offers' : 'Open retailer listing'}
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </li>
                ))}
              </ol>
            )}

            <p className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              Search targets Calgary, Alberta, Canada. Names, retailers, prices, package details, and links come from SerpApi; calculated per-unit prices use only a stated package count and the provider-listed price. Homi does not verify currency, current stock, taxes, shipping, or checkout totals. These results do not place an order.
            </p>
          </div>
        )}

        {!result && !search.error && (
          <p className="text-xs text-muted-foreground">
            SerpApi’s Free plan allows 250 searches per month; Homi stops after 100 monthly searches for the whole project. No paid plan or automatic retry is enabled.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
