import { useEffect, useMemo, useRef, useState } from "react";
import {
  getListPurchasesQueryKey,
  useCreatePurchaseProposal,
  useSearchProductOffers,
  type ProductOffer,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Search, ShoppingBag } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ProductOfferControlsPanel } from "@/components/product-offer-controls-panel";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/util";
import {
  getOfferPricePrefill,
  parseCadCents,
  type OfferPriceSource,
} from "@/lib/purchase-offer-price";
import {
  DEFAULT_PRODUCT_OFFER_FILTERS,
  filterAndSortProductOffers,
  hasActiveOfferFilters,
  resetProductOfferFilters,
  shouldExpandExcludedResults,
  type ProductOfferFilters,
} from "@/lib/product-offer-controls";

export type ProductSearchItem = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  lowThreshold: number;
  suggestedAdd?: number | null;
};

const POSTAL_CODE_PATTERN = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTVWXYZ] ?\d[ABCEGHJ-NPRSTVWXYZ]\d$/i;

function formatPostalCode(value: string): string {
  const compact = value.replace(/\s/g, "").toUpperCase();
  return compact.length === 6 ? `${compact.slice(0, 3)} ${compact.slice(3)}` : compact;
}

function offerTierLabel(offer: ProductOffer): string {
  return offer.offerTier === "calgary_delivery"
    ? "Tier 1 · Calgary, Alberta, or Canada-wide delivery in provider text"
    : "Tier 2 · Canadian retailer offers delivery; confirm at checkout";
}

function exclusionReasonLabel(
  reason: ProductOffer["exclusionReason"] | "unreadable_result" | "result_limit",
): string {
  switch (reason) {
    case "pickup_only": return "Pickup only; no delivery shown";
    case "delivery_unavailable": return "Provider says delivery is unavailable";
    case "non_canadian": return "Non-Canadian retailer";
    case "retailer_not_confirmed_canadian": return "Retailer is not confirmed as Canadian";
    case "no_delivery_evidence": return "Provider did not show delivery";
    case "irrelevant_product": return "Listing does not match this inventory item";
    case "incomplete_listing": return "Listing is missing product, retailer, price, or link details";
    case "unreadable_result": return "Provider result could not be read";
    case "result_limit": return "Result exceeded Homi’s processing limit";
    default: return "Listing did not pass the delivery checks";
  }
}

function defaultUnitsPerPackage(itemName: string): number {
  const normalized = itemName.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return normalized.includes("toiletpaper")
    || normalized.includes("toilettissue")
    || normalized.includes("bathroomtissue")
    ? 12
    : 1;
}

function hasFixedUnitsPerPackage(itemName: string): boolean {
  const normalized = itemName.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return normalized.includes("toiletpaper")
    || normalized.includes("toilettissue")
    || normalized.includes("bathroomtissue")
    || normalized.includes("dishsoap");
}

function formatCadCents(cents: number): string {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(cents / 100);
}

function OfferCard({
  offer,
  index,
  onPropose,
  excluded = false,
}: {
  offer: ProductOffer;
  index: number;
  onPropose?: (offer: ProductOffer) => void;
  excluded?: boolean;
}) {
  return (
    <li
      data-testid={`card-product-offer-${offer.id}`}
      className="flex flex-col rounded-2xl border border-border bg-card p-4"
    >
      <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground">
        Provider listing {index + 1}
      </p>
      <h4 className="mt-1 font-medium">{offer.title}</h4>
      <p className="mt-2 text-sm text-muted-foreground">
        {offer.retailer ?? "Retailer not supplied"}
      </p>
      <p className="mt-3 text-lg font-semibold" data-testid={`text-offer-price-${offer.id}`}>
        Listed package price: {offer.listedPrice ?? "Not supplied"}
      </p>
      <p className="text-xs text-muted-foreground">
        {offer.currencyConfirmed && offer.currencyCode
          ? `Provider supplied currency: ${offer.currencyCode}`
          : "Currency is unconfirmed; this is not confirmed as CAD."}
      </p>
      {offer.packageQuantity && offer.packageUnit ? (
        <>
          <p className="mt-2 text-xs text-muted-foreground">
            Provider-stated quantity: {offer.packageQuantity} {offer.packageUnit}
          </p>
          {offer.calculatedUnitPrice && (
            <p className="mt-1 text-xs text-muted-foreground">
              Calculated unit price: {offer.calculatedUnitPrice} per {offer.packageUnit.replace(/s$/, "")}
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          {offer.packDetails ?? "Package size was not stated clearly."} Unit count and unit price are unconfirmed.
        </p>
      )}
      <p
        className="mt-3 rounded-lg bg-secondary/60 px-2.5 py-2 text-xs font-medium"
        data-testid={`status-local-offer-${offer.id}`}
      >
        {excluded ? exclusionReasonLabel(offer.exclusionReason) : offerTierLabel(offer)}
      </p>
      {offer.localCoverageSource && (
        <a
          className="homi-link mt-2 inline-flex items-center gap-1 text-xs"
          href={offer.localCoverageSource}
          target="_blank"
          rel="noopener noreferrer"
        >
          Check retailer store locator
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}
      {offer.availability && (
        <p className="mt-2 text-xs text-muted-foreground">
          Provider evidence: “{offer.availability}”. Confirm current delivery availability and price with the retailer.
        </p>
      )}
      {offer.productUrl && (
        <div className="mt-auto flex flex-wrap items-center gap-4 pt-4">
          <a
            className="homi-link inline-flex items-center gap-1 text-sm"
            href={offer.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid={`link-product-offer-${offer.id}`}
          >
            {offer.productUrlType === "google_shopping"
              ? "Open Google Shopping listing"
              : "Open retailer product page"}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          {onPropose && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => onPropose(offer)}
            >
              Propose purchase
            </Button>
          )}
        </div>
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
  const createProposal = useCreatePurchaseProposal();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [postalCode, setPostalCode] = useState("");
  const [proposalOffer, setProposalOffer] = useState<ProductOffer | null>(null);
  const [estimatedPackageCad, setEstimatedPackageCad] = useState("");
  const [priceSource, setPriceSource] = useState<OfferPriceSource>("manual");
  const [unconfirmedPriceAccepted, setUnconfirmedPriceAccepted] = useState(false);
  const [packageCount, setPackageCount] = useState("1");
  const [unitsPerPackage, setUnitsPerPackage] = useState("1");
  const [proposalKey, setProposalKey] = useState(() => crypto.randomUUID());
  const [debugOpen, setDebugOpen] = useState(false);
  const [filters, setFilters] = useState<ProductOfferFilters>(resetProductOfferFilters);
  const [excludedExpanded, setExcludedExpanded] = useState(false);
  const proposalFormRef = useRef<HTMLElement | null>(null);
  const proposalHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const result = search.data;
  const normalizedPostalCode = formatPostalCode(postalCode.trim());
  const hasPostalCode = postalCode.trim().length > 0;
  const postalCodeValid = !hasPostalCode || (
    POSTAL_CODE_PATTERN.test(normalizedPostalCode) &&
    /^T[123]/i.test(normalizedPostalCode)
  );
  const searchesRemaining = result?.searchesRemainingThisMonth;
  const offers = result?.offers ?? [];
  const tierOneOffers = offers.filter((offer) => offer.offerTier === "calgary_delivery");
  const tierTwoOffers = offers.filter((offer) => offer.offerTier === "canadian_delivery");
  const excludedOffers = result?.excludedOffers ?? [];
  const filteredListings = useMemo(
    () => filterAndSortProductOffers(offers, excludedOffers, filters),
    [offers, excludedOffers, filters],
  );
  const totalFetchedListings = offers.length + excludedOffers.length;
  const matchingListingsCount = filteredListings.offers.length + filteredListings.excludedOffers.length;
  const keepDefaultTierGrouping = !hasActiveOfferFilters(filters);
  const excludedResultsOpen = excludedExpanded
    || shouldExpandExcludedResults(filters, filteredListings.excludedOffers.length);
  const parsedPackagePrice = parseCadCents(estimatedPackageCad);
  const parsedPackageCount = Number(packageCount);
  const parsedUnitsPerPackage = Number(unitsPerPackage);
  const validPackageCount = Number.isInteger(parsedPackageCount)
    && parsedPackageCount >= 1 && parsedPackageCount <= 100;
  const validUnitsPerPackage = Number.isInteger(parsedUnitsPerPackage)
    && parsedUnitsPerPackage >= 1 && parsedUnitsPerPackage <= 1000;
  const estimatedTotalCents = parsedPackagePrice !== null && validPackageCount
    ? parsedPackagePrice * parsedPackageCount
    : null;
  const inventoryUnitsAdded = validPackageCount && validUnitsPerPackage
    ? parsedPackageCount * parsedUnitsPerPackage
    : null;
  const listedCadCents =
    proposalOffer?.currencyConfirmed && proposalOffer.currencyCode === "CAD"
      ? parseCadCents(proposalOffer.listedPrice ?? "")
      : null;
  const estimateBasis =
    listedCadCents !== null && parsedPackagePrice === listedCadCents
      ? "listing_price"
      : "household_estimate";
  const needsUnconfirmedPriceAcceptance = priceSource === "unconfirmed_listing";

  useEffect(() => {
    if (!proposalOffer) return;
    const frame = window.requestAnimationFrame(() => {
      proposalFormRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
      proposalHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [proposalOffer]);

  const startProposal = (offer: ProductOffer) => {
    setProposalOffer(offer);
    const prefill = getOfferPricePrefill(offer);
    setEstimatedPackageCad(prefill.value);
    setPriceSource(prefill.source);
    setUnconfirmedPriceAccepted(false);
    setPackageCount("1");
    setUnitsPerPackage(String(defaultUnitsPerPackage(item.name)));
    setProposalKey(crypto.randomUUID());
  };

  const submitProposal = () => {
    if (
      !proposalOffer?.productUrl
      || parsedPackagePrice === null
      || (needsUnconfirmedPriceAcceptance && !unconfirmedPriceAccepted)
      || estimatedTotalCents === null
      || !validUnitsPerPackage
      || inventoryUnitsAdded === null
      || estimatedTotalCents > 10_000_000
      || inventoryUnitsAdded > 100_000
    ) return;
    createProposal.mutate(
      {
        householdId,
        data: {
          itemId: item.id,
          itemName: item.name,
          productTitle: proposalOffer.title,
          retailer: proposalOffer.retailer ?? "Retailer not supplied",
          productUrl: proposalOffer.productUrl,
          listedPrice: proposalOffer.listedPrice,
          currencyCode: proposalOffer.currencyCode,
          estimatedTotalCents,
          estimateBasis,
          packageCount: parsedPackageCount,
          unitsPerPackage: parsedUnitsPerPackage,
          idempotencyKey: proposalKey,
        },
      },
      {
        onSuccess: async () => {
          await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
          toast({
            title: "Proposal sent for admin review",
            description: "This is an estimate only. No order or payment was made.",
            variant: "success",
          });
          onClose();
          setLocation("/purchases");
        },
        onError: (error) =>
          toast({ title: "Could not create proposal", description: errMsg(error), variant: "destructive" }),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-3xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-2xl">
            <ShoppingBag className="h-5 w-5 text-accent" aria-hidden="true" />
            Compare retailer listings
          </DialogTitle>
          <DialogDescription>
            Calgary/Alberta or Canada-wide delivery appears first. Canadian retailer delivery appears second; confirm exact availability and price with the retailer.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 rounded-2xl bg-secondary/50 p-4">
          <div>
            <p className="font-medium">{item.name}</p>
            <p className="text-sm text-muted-foreground">
              {item.quantity} {item.unit} on the shelf · low at {item.lowThreshold} {item.unit}
            </p>
            {item.suggestedAdd !== undefined && (
              <p className="mt-1 text-sm text-accent">
                {item.suggestedAdd === null
                  ? "Gemini could not estimate a restock quantity from recent usage."
                  : `Gemini suggested adding ${item.suggestedAdd} ${item.unit}.`}
              </p>
            )}
          </div>
          <p className="text-sm font-medium">Search region: Calgary, Alberta, Canada</p>
          <label className="block max-w-sm space-y-1 text-sm font-medium" htmlFor="input-product-search-postal">
            <span>Calgary postal code (optional)</span>
            <Input
              id="input-product-search-postal"
              data-testid="input-product-search-postal"
              autoComplete="postal-code"
              value={postalCode}
              onChange={(event) => {
                setPostalCode(event.target.value.toUpperCase());
                setFilters(resetProductOfferFilters());
                setExcludedExpanded(false);
                search.reset();
                setProposalOffer(null);
              }}
              maxLength={7}
              aria-invalid={postalCode.trim() !== "" && !postalCodeValid}
              aria-required="false"
            />
          </label>
          {postalCode.trim() !== "" && !postalCodeValid && (
            <p role="alert" className="text-xs text-destructive" data-testid="status-invalid-postal">
              Enter a valid Calgary postal code beginning with T1, T2, or T3, such as T2X 1A1.
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Postal code is optional. Results are for Calgary delivery; confirm exact availability with the retailer.
          </p>
          <Button
            type="button"
            className="rounded-full"
            disabled={search.isPending || searchesRemaining === 0 || !postalCodeValid}
            onClick={() => {
              setProposalOffer(null);
              setFilters(resetProductOfferFilters());
              setExcludedExpanded(false);
              search.reset();
              search.mutate({
                householdId,
                itemId: item.id,
                data: {
                  city: "Calgary",
                  province: "Alberta",
                  ...(hasPostalCode ? { postalCode: normalizedPostalCode } : {}),
                },
              });
            }}
            data-testid="button-search-product-offers"
          >
            <Search className="mr-2 h-4 w-4" />
            {search.isPending ? "Searching offers…" : result ? "Search Calgary again" : "Search offers"}
          </Button>
        </div>

        {search.error && (
          <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
            {errMsg(search.error)}
          </p>
        )}

        {result && (
          <div className="space-y-4" aria-live="polite">
            <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              <span>Query: {result.query}</span>
              <span>
                {result.postalCodeUsed
                  ? `Postal code supplied · SerpApi region: Calgary`
                  : "SerpApi region: Calgary"}
              </span>
              {result.cacheHit
                ? <span>Cached result · no new SerpApi search used</span>
                : searchesRemaining !== null
                  ? <span>{searchesRemaining} of 100 monthly searches remain</span>
                  : null}
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-expanded={debugOpen}
                aria-controls="product-search-debug"
                onClick={() => setDebugOpen((open) => !open)}
                data-testid="button-toggle-search-debug"
              >
                {debugOpen ? "Hide search diagnostics" : "Show search diagnostics"}
              </Button>
            </div>

            {debugOpen && (
              <section
                id="product-search-debug"
                className="rounded-xl border border-border bg-secondary/40 p-3 text-xs"
                aria-label="Product search diagnostics"
                data-testid="panel-search-debug"
              >
                <p>
                  Raw results: {result.debug.rawResultCount} · Readable: {result.debug.normalizedResultCount} ·
                  Tier 1: {result.debug.tierOneCount} · Tier 2: {result.debug.tierTwoCount} ·
                  Dropped: {result.debug.droppedCount}
                </p>
                {result.debug.droppedByReason.length > 0 ? (
                  <ul className="mt-2 list-inside list-disc">
                    {result.debug.droppedByReason.map(({ reason, count }) => (
                      <li key={reason}>{exclusionReasonLabel(reason)}: {count}</li>
                    ))}
                  </ul>
                ) : <p className="mt-1">No results were filtered out.</p>}
              </section>
            )}

            <ProductOfferControlsPanel
              offers={offers}
              excludedOffers={excludedOffers}
              filters={filters}
              onFiltersChange={setFilters}
              onReset={() => {
                setFilters(resetProductOfferFilters());
                setExcludedExpanded(false);
              }}
              matchingCount={matchingListingsCount}
              totalCount={totalFetchedListings}
            />

            {totalFetchedListings > 0 && matchingListingsCount === 0 ? (
              <p
                data-testid="status-offer-filter-empty"
                className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground"
              >
                No listings match these filters. Try a wider price range, another retailer, or reset the filters.
              </p>
            ) : null}

            {totalFetchedListings === 0 ? (
              <p
                data-testid="status-offers-empty"
                className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground"
              >
                {result.debug.rawResultCount === 0
                  ? "No delivery offers found. SerpApi returned no shopping results."
                  : `No delivery offers passed Homi’s filters. ${result.debug.rawResultCount} raw results were returned; check diagnostics and the collapsed results for drop reasons.`}
              </p>
            ) : null}

            {!keepDefaultTierGrouping && filteredListings.offers.length > 0 && (
              <section aria-labelledby="filtered-delivery-listings">
                <h3 id="filtered-delivery-listings" className="mb-3 font-medium">Matching delivery listings</h3>
                <ol className="grid gap-3 sm:grid-cols-2">
                  {filteredListings.offers.map((offer, index) => (
                    <OfferCard key={offer.id} offer={offer} index={index} onPropose={startProposal} />
                  ))}
                </ol>
              </section>
            )}

            {keepDefaultTierGrouping && tierOneOffers.length > 0 && (
              <section aria-labelledby="tier-one-listings">
                <h3 id="tier-one-listings" className="font-medium">
                  Tier 1 · Calgary, Alberta, or Canada-wide delivery
                </h3>
                <p className="mb-3 text-xs text-muted-foreground">
                  The provider’s delivery text names Calgary, Alberta, or Canada-wide service.
                </p>
                <ol className="grid gap-3 sm:grid-cols-2">
                  {tierOneOffers.map((offer, index) => (
                    <OfferCard key={offer.id} offer={offer} index={index} onPropose={startProposal} />
                  ))}
                </ol>
              </section>
            )}

            {keepDefaultTierGrouping && tierTwoOffers.length > 0 && (
              <section aria-labelledby="tier-two-listings">
                <h3 id="tier-two-listings" className="font-medium">
                  Tier 2 · Canadian retailer delivery
                </h3>
                <p className="mb-3 text-xs text-muted-foreground">
                  Delivery is listed, but Calgary coverage is not stated. Confirm at checkout.
                </p>
                <ol className="grid gap-3 sm:grid-cols-2">
                  {tierTwoOffers.map((offer, index) => (
                    <OfferCard key={offer.id} offer={offer} index={index} onPropose={startProposal} />
                  ))}
                </ol>
              </section>
            )}

            {filteredListings.excludedOffers.length > 0 && (
              <details
                open={excludedResultsOpen}
                onToggle={(event) => setExcludedExpanded(event.currentTarget.open)}
                className="rounded-xl border border-border p-3"
                data-testid="details-excluded-offers"
              >
                <summary className="cursor-pointer text-sm font-medium">
                  Show all results anyway ({filteredListings.excludedOffers.length})
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">
                  These provider listings did not meet Homi’s delivery or product checks. They cannot be proposed for purchase here.
                </p>
                <ol className="mt-3 grid gap-3 sm:grid-cols-2">
                  {filteredListings.excludedOffers.map((offer, index) => (
                    <OfferCard key={offer.id} offer={offer} index={index} excluded />
                  ))}
                </ol>
              </details>
            )}

            <p
              className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground"
              data-testid="status-local-price-ranking"
            >
              No local price ranking is available. Confirm the current price and availability on the retailer’s product page.
            </p>
          </div>
        )}

        {!result && !search.error && (
          <p className="text-xs text-muted-foreground">
            Homi allows up to 100 SerpApi searches per month across the project. No automatic retries or paid upgrades are enabled.
          </p>
        )}

        {proposalOffer && (
          <section ref={proposalFormRef} className="scroll-mt-4 rounded-2xl border border-accent/30 bg-accent/5 p-4" aria-labelledby="proposal-form-heading">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 ref={proposalHeadingRef} id="proposal-form-heading" tabIndex={-1} className="rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                  Propose this for household review
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">{proposalOffer.title}</p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setProposalOffer(null)}>Cancel</Button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-sm font-medium" htmlFor="input-proposal-package-count">
                <span>Packages to buy</span>
                <Input
                  id="input-proposal-package-count"
                  data-testid="input-proposal-package-count"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={packageCount}
                  onChange={(event) => {
                    setPackageCount(event.target.value);
                    setProposalKey(crypto.randomUUID());
                  }}
                  aria-invalid={!validPackageCount}
                />
              </label>
              <label className="block space-y-1 text-sm font-medium" htmlFor="input-proposal-units-per-package">
                <span>Inventory {item.unit} per package</span>
                <Input
                  id="input-proposal-units-per-package"
                  data-testid="input-proposal-units-per-package"
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={unitsPerPackage}
                  disabled={hasFixedUnitsPerPackage(item.name)}
                  onChange={(event) => {
                    setUnitsPerPackage(event.target.value);
                    setProposalKey(crypto.randomUUID());
                  }}
                  aria-invalid={!validUnitsPerPackage}
                />
              </label>
            </div>
            <label className="mt-3 block max-w-xs space-y-1 text-sm font-medium" htmlFor="input-proposal-estimate">
              <span>Estimated price per package (CAD)</span>
              <Input
                id="input-proposal-estimate"
                data-testid="input-proposal-estimate"
                inputMode="decimal"
                placeholder="e.g. 8.99"
                value={estimatedPackageCad}
                onChange={(event) => {
                  setEstimatedPackageCad(event.target.value);
                  setPriceSource("manual");
                  setUnconfirmedPriceAccepted(false);
                  setProposalKey(crypto.randomUUID());
                }}
                aria-invalid={estimatedPackageCad !== "" && parsedPackagePrice === null}
              />
            </label>
            {needsUnconfirmedPriceAcceptance && (
              <div role="group" className="mt-3 flex max-w-xl items-start gap-2 rounded-xl border border-border bg-card/70 p-3 text-sm">
                <Checkbox
                  data-testid="checkbox-confirm-unconfirmed-price"
                  className="mt-0.5"
                  checked={unconfirmedPriceAccepted}
                  onCheckedChange={(checked) => setUnconfirmedPriceAccepted(checked === true)}
                  aria-labelledby="text-unconfirmed-price-confirmation"
                  aria-describedby="text-unconfirmed-price-disclaimer"
                />
                <div>
                  <p id="text-unconfirmed-price-confirmation" className="font-medium">
                    Use the listed amount as a household CAD estimate.
                  </p>
                  <p id="text-unconfirmed-price-disclaimer" className="mt-1 text-xs text-muted-foreground">
                    Listing currency: {proposalOffer?.currencyCode ?? "unconfirmed"}. No conversion is applied;
                    confirm the current CAD price with the retailer.
                  </p>
                </div>
              </div>
            )}
            <p className="mt-2 text-sm">
              Estimated total: <strong>{estimatedTotalCents === null ? "—" : formatCadCents(estimatedTotalCents)}</strong>
            </p>
            <p className="mt-1 text-sm">
              Simulated inventory increase: <strong>{inventoryUnitsAdded === null ? "—" : `+${inventoryUnitsAdded} ${item.unit}`}</strong>
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {priceSource === "unconfirmed_listing"
                ? "The numeric amount is prefilled from the provider listing, but its currency is not confirmed as CAD. Confirm the retailer’s current price before using it."
                : estimateBasis === "listing_price"
                ? "Price per package is prefilled from a provider listing marked CAD; final price, tax, delivery, and stock remain unverified."
                : priceSource === "confirmed_cad_listing"
                  ? "The provider-listed CAD amount is prefilled as a household estimate; the price, tax, delivery, and stock are not verified."
                  : proposalOffer.listedPrice
                    ? "Enter a household-estimated price per package in CAD; the provider price is not treated as a CAD quote."
                    : "No single readable amount was supplied. Enter a household-estimated price per package in CAD."}
              {" "}The total scales with package count. Inventory changes only when an admin records the simulated purchase; Stripe Test Mode payments alone never change stock.
            </p>
            {estimatedPackageCad !== "" && parsedPackagePrice === null && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                Enter a positive per-package CAD amount with at most two decimal places.
              </p>
            )}
            {inventoryUnitsAdded !== null && inventoryUnitsAdded > 100000 && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                The selected packages exceed the inventory limit.
              </p>
            )}
            {validPackageCount && estimatedTotalCents !== null && estimatedTotalCents > 10_000_000 && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                The household total exceeds the proposal limit.
              </p>
            )}
            <Button
              type="button"
              className="mt-4 rounded-full"
              disabled={
                createProposal.isPending
                || parsedPackagePrice === null
                || (needsUnconfirmedPriceAcceptance && !unconfirmedPriceAccepted)
                || !validPackageCount
                || !validUnitsPerPackage
                || estimatedTotalCents === null
                || estimatedTotalCents > 10_000_000
                || inventoryUnitsAdded === null
                || inventoryUnitsAdded > 100_000
              }
              onClick={submitProposal}
              data-testid="button-submit-purchase-proposal"
            >
              {createProposal.isPending ? "Sending proposal…" : "Send proposal for approval"}
            </Button>
          </section>
        )}

        <p className="rounded-xl border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          Local signals come from provider listing text and may change; verify on the retailer page. Prices are not checkout quotes.
          Homi does not place orders or collect payments.
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" className="rounded-full" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
