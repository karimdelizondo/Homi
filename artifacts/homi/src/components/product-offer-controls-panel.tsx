import { useMemo } from "react";
import type { ProductOffer } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  hasActiveOfferFilters,
  updateRetailerFilter,
  type ProductOfferFilters,
} from "@/lib/product-offer-controls";

export function ProductOfferControlsPanel({
  offers,
  excludedOffers,
  filters,
  onFiltersChange,
  onReset,
  matchingCount,
  totalCount,
  unitPriceAvailable,
  ratingAvailable,
}: {
  offers: ProductOffer[];
  excludedOffers: ProductOffer[];
  filters: ProductOfferFilters;
  onFiltersChange: (next: ProductOfferFilters) => void;
  onReset: () => void;
  matchingCount: number;
  totalCount: number;
  unitPriceAvailable: boolean;
  ratingAvailable: boolean;
}) {
  const retailers = useMemo(
    () => [...new Set([...offers, ...excludedOffers]
      .map((offer) => offer.retailer)
      .filter((retailer): retailer is string => !!retailer))]
      .sort((a, b) => a.localeCompare(b)),
    [offers, excludedOffers],
  );
  const priceSortActive = filters.sort === "price-asc" || filters.sort === "price-desc";
  const priceRangeActive = filters.minPrice.trim() !== "" || filters.maxPrice.trim() !== "";
  const minimum = filters.minPrice.trim() === "" ? null : Number(filters.minPrice);
  const maximum = filters.maxPrice.trim() === "" ? null : Number(filters.maxPrice);
  const invalidRange = minimum !== null && maximum !== null && minimum > maximum;

  return (
    <section
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
      aria-label="Sort and filter retailer listings"
      data-testid="panel-offer-controls"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-medium">Sort and filter</h3>
          <p className="text-xs text-muted-foreground">Controls apply to eligible and excluded results.</p>
        </div>
        {hasActiveOfferFilters(filters) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={onReset}
            data-testid="button-reset-offer-filters"
          >
            Reset filters
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium" htmlFor="select-offer-sort">
          <span>Sort listings</span>
          <select
            id="select-offer-sort"
            value={filters.sort}
            onChange={(event) => onFiltersChange({ ...filters, sort: event.target.value as ProductOfferFilters["sort"] })}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="select-offer-sort"
          >
            <option value="relevance">Relevance (default)</option>
            <option value="price-asc">Listed price: low to high</option>
            <option value="price-desc">Listed price: high to low</option>
            <option value="unit-price" disabled={!unitPriceAvailable}>
              Best unit price{unitPriceAvailable ? "" : " (not verified)"}
            </option>
            <option value="rating-desc" disabled={!ratingAvailable}>
              Customer rating: high to low (unavailable)
            </option>
          </select>
        </label>

        <label className="space-y-1 text-sm font-medium" htmlFor="select-offer-delivery">
          <span>Provider delivery text</span>
          <select
            id="select-offer-delivery"
            value={filters.delivery}
            onChange={(event) => onFiltersChange({ ...filters, delivery: event.target.value as ProductOfferFilters["delivery"] })}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="select-offer-delivery"
          >
            <option value="all">All listing groups</option>
            <option value="calgary">Text names Calgary, Alberta, or Canada-wide</option>
            <option value="canadian">Canadian delivery listed; destination unstated</option>
            <option value="excluded">Excluded results</option>
          </select>
        </label>

        <div className="space-y-1 sm:col-span-2">
          <p className="text-sm font-medium">Listed price range</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs text-muted-foreground" htmlFor="input-offer-min-price">
              <span>Minimum listed amount</span>
              <Input
                id="input-offer-min-price"
                data-testid="input-offer-min-price"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                placeholder="No minimum"
                value={filters.minPrice}
                onChange={(event) => onFiltersChange({ ...filters, minPrice: event.target.value })}
                className="text-foreground"
              />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground" htmlFor="input-offer-max-price">
              <span>Maximum listed amount</span>
              <Input
                id="input-offer-max-price"
                data-testid="input-offer-max-price"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                placeholder="No maximum"
                value={filters.maxPrice}
                onChange={(event) => onFiltersChange({ ...filters, maxPrice: event.target.value })}
                className="text-foreground"
              />
            </label>
          </div>
          {invalidRange && (
            <p role="alert" className="text-xs text-destructive" data-testid="status-invalid-offer-price-range">
              The minimum listed amount must not exceed the maximum.
            </p>
          )}
          {(priceSortActive || priceRangeActive) && (
            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="status-illustrative-price-sort">
              These controls use only the numeric amount shown in each listing. Currencies may differ and are not converted, so ordering and range matches are illustrative—not a confirmed CAD comparison. Listings without a readable amount are omitted while a range is active.
            </p>
          )}
        </div>
      </div>

      <details className="rounded-xl border border-border px-3 py-2" data-testid="details-retailer-filter">
        <summary className="cursor-pointer text-sm font-medium">
          Retailer{filters.retailers.length ? ` · ${filters.retailers.length} selected` : " · all"}
        </summary>
        {retailers.length > 0 ? (
          <fieldset className="mt-3 grid max-h-40 gap-2 overflow-y-auto sm:grid-cols-2">
            <legend className="sr-only">Filter by retailer</legend>
            {retailers.map((retailer, index) => (
              <label key={retailer} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-secondary/70">
                <input
                  type="checkbox"
                  checked={filters.retailers.includes(retailer)}
                  onChange={(event) => onFiltersChange({
                    ...filters,
                    retailers: updateRetailerFilter(filters.retailers, retailer, event.target.checked),
                  })}
                  className="h-4 w-4 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid={`checkbox-offer-retailer-${index}`}
                />
                <span>{retailer}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">No retailer names were supplied for these listings.</p>
        )}
      </details>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm" aria-live="polite">
        <p data-testid="status-offer-filter-count">
          <strong>{matchingCount}</strong> of {totalCount} fetched listings match
        </p>
        <p className="text-xs text-muted-foreground">
          {offers.length} eligible · {excludedOffers.length} excluded
        </p>
      </div>

      {!unitPriceAvailable && (
        <p className="text-xs text-muted-foreground" data-testid="status-unit-price-unavailable">
          Best unit price is unavailable: these results do not provide verified comparable CAD prices and package quantities.
        </p>
      )}
      {!ratingAvailable && (
        <p className="text-xs text-muted-foreground" data-testid="status-rating-unavailable">
          Customer-rating sorting and filtering are unavailable because provider results contain no genuine rating data.
        </p>
      )}
      {(filters.delivery === "calgary" || filters.delivery === "canadian") && (
        <p className="text-xs text-muted-foreground" data-testid="status-provider-delivery-filter">
          This filter reflects the wording in provider listings and Homi’s classification. It does not confirm retailer stock, service coverage, or delivery at checkout.
        </p>
      )}
      {invalidRange && <span className="sr-only">No results are shown for an invalid price range.</span>}
    </section>
  );
}
