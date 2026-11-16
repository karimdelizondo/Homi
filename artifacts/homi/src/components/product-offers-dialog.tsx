import { useState } from 'react';
import { useSearchProductOffers, type ProductOffer } from '@workspace/api-client-react';
import { ExternalLink, Search, ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { errMsg } from '@/lib/util';

export type ProductSearchItem = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  lowThreshold: number;
  suggestedAdd?: number | null;
};

function statusTitle(status: ProductOffer['localAvailabilityStatus']): string {
  switch (status) {
    case 'pickup_verified': return 'Pickup availability verified';
    case 'delivery_verified': return 'Delivery eligibility verified';
    case 'local_store_availability_unverified': return 'Calgary store found; item availability unverified';
    case 'online_delivery_unverified': return 'Online offer; Calgary delivery unverified';
    case 'not_available_locally': return 'Not available locally';
    case 'coverage_unknown': return 'Retailer coverage not verified for this city';
  }
}

function ProductOfferCard({ offer, index }: { offer: ProductOffer; index: number }) {
  return (
    <li
      key={`${offer.id}-${index}`}
      data-testid={`card-product-offer-${offer.id}`}
      className="flex flex-col rounded-2xl border border-border bg-card p-4"
    >
      <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground">
        Product listing {index + 1}
      </p>
      <h3 className="mt-1 font-medium">{offer.title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{offer.retailer ?? 'Retailer not supplied'}</p>

      <p className="mt-3 text-lg font-semibold" data-testid={`text-offer-price-${offer.id}`}>
        Provider-listed price: {offer.listedPrice ?? 'Not supplied'}
      </p>
      <p className="text-xs text-muted-foreground">
        {offer.currencyConfirmed && offer.currencyCode
          ? `Currency explicitly supplied: ${offer.currencyCode}`
          : 'Currency code not supplied; this price is not confirmed as CAD.'}
      </p>

      {offer.packageType !== 'unknown' && (
        <p className="mt-2 text-xs text-muted-foreground">
          Package format: {offer.packageType}
        </p>
      )}
      {offer.packageQuantity && offer.packageUnit ? (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            Explicit package count: {offer.packageQuantity} {offer.packageUnit}
          </p>
          {offer.calculatedUnitPrice && (
            <p className="mt-1 text-xs text-muted-foreground">
              Calculated from provider-listed price: {offer.calculatedUnitPrice} per {offer.packageUnit.replace(/s$/, '')}
            </p>
          )}
        </>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          {offer.packDetails ?? 'Package size was not stated clearly.'} Individual-unit count is unconfirmed; no unit price or local ranking.
        </p>
      )}

      <p
        className="mt-3 rounded-lg bg-secondary/60 px-2.5 py-2 text-xs font-medium"
        data-testid={`status-local-offer-${offer.id}`}
      >
        {statusTitle(offer.localAvailabilityStatus)}
      </p>
      {offer.localStorePresence === 'confirmed' && (
        <p className="mt-1 text-xs text-muted-foreground">
          The official store locator confirms a store in this city, not this product's stock or local price.
        </p>
      )}
      {offer.localStorePresence === 'not_listed' && (
        <p className="mt-1 text-xs text-muted-foreground">
          No local store was listed in the checked retailer locator. Delivery eligibility remains unverified.
        </p>
      )}
      {offer.localCoverageSource && (
        <a
          className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline"
          href={offer.localCoverageSource}
          target="_blank"
          rel="noopener noreferrer"
        >
          Official store-coverage source
          {offer.localCoverageCheckedAt ? ` · checked ${offer.localCoverageCheckedAt}` : ''}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}

      {offer.availability && (
        <p className="mt-2 text-xs text-muted-foreground">
          Provider text: “{offer.availability}” (not verified for this city or item).
        </p>
      )}
      {offer.providerDetails.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
          {offer.providerDetails.map((detail, detailIndex) => <li key={detailIndex}>{detail}</li>)}
        </ul>
      )}
      {offer.eligibleForLocalPriceRanking && (
        <p className="mt-2 text-xs font-medium text-emerald-700">Eligible for local price ranking</p>
      )}
      {offer.productUrl && (
        <a
          className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-medium text-accent hover:underline"
          href={offer.productUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {offer.productUrlType === 'google_shopping' ? 'View Google Shopping listing' : 'Open retailer listing'}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      )}
    </li>
  );
}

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
  const [city, setCity] = useState('Calgary');
  const [province, setProvince] = useState('Alberta');
  const [postalCode, setPostalCode] = useState('');
  const result = search.data;
  const searchesRemaining = result?.searchesRemainingThisMonth;
  const searchedAt = result ? new Date(result.searchedAt).toLocaleString() : null;
  const postalCodeValid = !postalCode.trim() ||
    /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/.test(postalCode.trim());
  const locationValid = city.trim().length >= 2 && province.trim().length >= 2;
  const offers = result?.offers ?? [];
  const localStoreCandidates = offers.filter(offer =>
    offer.localStorePresence === 'confirmed' ||
    offer.localAvailabilityStatus === 'pickup_verified' ||
    offer.localAvailabilityStatus === 'delivery_verified');
  const otherOffers = offers.filter(offer =>
    offer.localStorePresence !== 'confirmed' &&
    offer.localAvailabilityStatus !== 'pickup_verified' &&
    offer.localAvailabilityStatus !== 'delivery_verified');
  const locallyRankableOffers = offers.filter(offer => offer.eligibleForLocalPriceRanking);

  const clearStaleResults = () => search.reset();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-3xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-2xl">
            <ShoppingBag className="h-5 w-5 text-accent" aria-hidden="true" />
            Find product offers
          </DialogTitle>
          <DialogDescription>
            Search provider listings for {item.name}. Search location is not proof of local stock or delivery eligibility.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 rounded-2xl bg-secondary/50 p-4">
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

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm font-medium" htmlFor="input-product-search-city">
              <span>City</span>
              <Input
                id="input-product-search-city"
                data-testid="input-product-search-city"
                autoComplete="address-level2"
                value={city}
                onChange={(event) => { setCity(event.target.value); clearStaleResults(); }}
                maxLength={60}
              />
            </label>
            <label className="space-y-1 text-sm font-medium" htmlFor="input-product-search-province">
              <span>Province or territory</span>
              <Input
                id="input-product-search-province"
                data-testid="input-product-search-province"
                autoComplete="address-level1"
                value={province}
                onChange={(event) => { setProvince(event.target.value); clearStaleResults(); }}
                maxLength={40}
              />
            </label>
            <label className="space-y-1 text-sm font-medium" htmlFor="input-product-search-postal">
              <span>Postal code (optional)</span>
              <Input
                id="input-product-search-postal"
                data-testid="input-product-search-postal"
                autoComplete="postal-code"
                value={postalCode}
                onChange={(event) => { setPostalCode(event.target.value.toUpperCase()); clearStaleResults(); }}
                maxLength={7}
                aria-invalid={!postalCodeValid}
              />
            </label>
          </div>
          {!postalCodeValid && (
            <p role="alert" className="text-xs text-destructive" data-testid="status-invalid-postal">
              Enter a valid Canadian postal code, or leave the field empty.
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            A postal code is sent to SerpApi only to localize this search; it is not saved by Homi and does not verify pickup, delivery, or stock.
          </p>
          <Button
            type="button"
            className="rounded-full"
            disabled={search.isPending || searchesRemaining === 0 || !locationValid || !postalCodeValid}
            onClick={() => search.mutate({
              householdId,
              itemId: item.id,
              data: {
                city: city.trim(),
                province: province.trim(),
                ...(postalCode.trim() ? { postalCode: postalCode.trim().toUpperCase() } : {}),
              },
            })}
            data-testid="button-search-product-offers"
          >
            <Search className="mr-2 h-4 w-4" />
            {search.isPending ? 'Searching offers…' : result ? 'Search this location again' : 'Search offers'}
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
              <span>Location: {result.location}{result.postalCodeUsed ? ' · postal code supplied' : ''}</span>
              <span>Retrieved {searchedAt}</span>
              <span>{result.searchesRemainingThisMonth} of 100 monthly Homi searches remain</span>
            </div>

            {result.offers.length === 0 ? (
              <p data-testid="status-offers-empty" className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                No relevant offers were returned. Homi does not substitute mock products or prices.
              </p>
            ) : (
              <div className="space-y-5">
                <section aria-labelledby="local-candidate-heading">
                  <h3 id="local-candidate-heading" className="font-medium">Local stores and verified fulfillment</h3>
                  <p className="mb-3 text-xs text-muted-foreground">
                    A store locator confirms retailer presence only. Pickup or delivery labels require product-specific evidence.
                  </p>
                  {localStoreCandidates.length > 0 ? (
                    <ol className="grid gap-3 sm:grid-cols-2">
                      {localStoreCandidates.map((offer, index) => <ProductOfferCard key={offer.id} offer={offer} index={index} />)}
                    </ol>
                  ) : (
                    <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                      No local stores or verified fulfillment were returned for {result.location}.
                    </p>
                  )}
                </section>

                <section aria-labelledby="other-offers-heading">
                  <h3 id="other-offers-heading" className="font-medium">Other listings — not included in local ranking</h3>
                  <p className="mb-3 text-xs text-muted-foreground">
                    Delivery eligibility is unverified, or retailer coverage is unknown for this city.
                  </p>
                  {otherOffers.length > 0 ? (
                    <ol className="grid gap-3 sm:grid-cols-2">
                      {otherOffers.map((offer, index) => <ProductOfferCard key={offer.id} offer={offer} index={index + localStoreCandidates.length} />)}
                    </ol>
                  ) : (
                    <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                      No other listings were returned.
                    </p>
                  )}
                </section>

                <p
                  className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground"
                  data-testid="status-local-price-ranking"
                >
                  {locallyRankableOffers.length > 0
                    ? `${locallyRankableOffers.length} offers have verified local fulfillment and CAD pricing.`
                    : 'No local price ranking is available. SerpApi does not confirm item-level pickup, delivery eligibility, local checkout price, or currency for these offers.'}
                </p>
              </div>
            )}

            <p className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              Search location only personalizes the Google Shopping query. Official retailer store locators can confirm local store presence, but product stock, pickup, delivery, and local price need retailer-specific evidence. Homi labels a currency only when the provider explicitly supplies it. These results do not place an order.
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
