import { useState } from "react";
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
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/util";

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

function availabilityLabel(offer: ProductOffer): string {
  switch (offer.localAvailabilityStatus) {
    case "pickup_verified":
      return "Provider reports local pickup or nearby stock";
    case "delivery_verified":
      return "Provider says it ships to Calgary or Alberta";
    case "local_store_availability_unverified":
      return "Retailer has a Calgary store; item and branch availability unverified";
    case "online_delivery_unverified":
      return "Online listing; Calgary delivery unverified";
    case "not_available_locally":
      return "Not available locally";
    case "coverage_unknown":
      return "Calgary store presence and availability unverified";
  }
}

function parseCadCents(value: string): number | null {
  const normalized = value.trim().replace(/[$\s]/g, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function OfferCard({
  offer,
  index,
  onPropose,
}: {
  offer: ProductOffer;
  index: number;
  onPropose: (offer: ProductOffer) => void;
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
        {availabilityLabel(offer)}
      </p>
      {offer.localCoverageSource && (
        <a
          className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline"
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
          Provider evidence: “{offer.availability}”. Confirm current stock and pickup details with the retailer.
        </p>
      )}
      {offer.productUrl && (
        <div className="mt-auto flex flex-wrap items-center gap-4 pt-4">
          <a
            className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline"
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
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-full"
            onClick={() => onPropose(offer)}
          >
            Propose purchase
          </Button>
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
  const [estimatedCad, setEstimatedCad] = useState("");
  const [proposalKey, setProposalKey] = useState(() => crypto.randomUUID());
  const result = search.data;
  const normalizedPostalCode = formatPostalCode(postalCode.trim());
  const postalCodeValid =
    POSTAL_CODE_PATTERN.test(normalizedPostalCode) &&
    /^T[123]/i.test(normalizedPostalCode);
  const searchesRemaining = result?.searchesRemainingThisMonth;
  const offers = result?.offers ?? [];
  const CalgaryStoreOffers = offers.filter((offer) =>
    offer.localAvailabilityStatus === "pickup_verified");
  const shippingOffers = offers.filter((offer) =>
    offer.localAvailabilityStatus === "delivery_verified");
  const onlineDeliveryOffers = offers.filter((offer) =>
    offer.localAvailabilityStatus === "online_delivery_unverified");
  const parsedEstimate = parseCadCents(estimatedCad);
  const listedCadCents =
    proposalOffer?.currencyConfirmed && proposalOffer.currencyCode === "CAD"
      ? parseCadCents(proposalOffer.listedPrice ?? "")
      : null;
  const estimateBasis =
    listedCadCents !== null && parsedEstimate === listedCadCents
      ? "listing_price"
      : "household_estimate";

  const startProposal = (offer: ProductOffer) => {
    setProposalOffer(offer);
    const cents = offer.currencyConfirmed && offer.currencyCode === "CAD"
      ? parseCadCents(offer.listedPrice ?? "")
      : null;
    setEstimatedCad(cents === null ? "" : (cents / 100).toFixed(2));
    setProposalKey(crypto.randomUUID());
  };

  const submitProposal = () => {
    if (!proposalOffer?.productUrl || parsedEstimate === null) return;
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
          estimatedTotalCents: parsedEstimate,
          estimateBasis,
          idempotencyKey: proposalKey,
        },
      },
      {
        onSuccess: async () => {
          await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
          toast({
            title: "Proposal sent for admin review",
            description: "This is an estimate only. No order or payment was made.",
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
            Calgary-region listings for {item.name}. Online offers with shipping information are shown, with destination uncertainty labeled.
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
          <p className="text-sm font-medium">Search area: Calgary, Alberta, Canada</p>
          <label className="block max-w-sm space-y-1 text-sm font-medium" htmlFor="input-product-search-postal">
            <span>Calgary postal code (required)</span>
            <Input
              id="input-product-search-postal"
              data-testid="input-product-search-postal"
              autoComplete="postal-code"
              value={postalCode}
              onChange={(event) => {
                setPostalCode(event.target.value.toUpperCase());
                search.reset();
                setProposalOffer(null);
              }}
              maxLength={7}
              aria-invalid={postalCode.trim() !== "" && !postalCodeValid}
              aria-required="true"
              required
            />
          </label>
          {postalCode.trim() !== "" && !postalCodeValid && (
            <p role="alert" className="text-xs text-destructive" data-testid="status-invalid-postal">
              Enter a valid Calgary postal code beginning with T1, T2, or T3, such as T2X 1A1.
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Your postal code is sent to OpenStreetMap Nominatim for Calgary validation. SerpApi receives Calgary as the
            search region, not your postal code. Homi does not save it to your account or database; it is temporarily
            cached in memory.{" "}
            <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              © OpenStreetMap contributors
            </a>
          </p>
          <Button
            type="button"
            className="rounded-full"
            disabled={search.isPending || searchesRemaining === 0 || !postalCodeValid}
            onClick={() => {
              setProposalOffer(null);
              search.reset();
              search.mutate({
                householdId,
                itemId: item.id,
                data: {
                  city: "Calgary",
                  province: "Alberta",
                  postalCode: normalizedPostalCode,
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
              <span>Validated postal area: {normalizedPostalCode} · SerpApi region: Calgary</span>
              {result.cacheHit
                ? <span>Cached result · no new SerpApi search used</span>
                : searchesRemaining !== null
                  ? <span>{searchesRemaining} of 100 monthly searches remain</span>
                  : null}
            </div>

            {CalgaryStoreOffers.length === 0 ? (
              <p
                data-testid="status-offers-empty"
                className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground"
              >
                No provider-confirmed local pickup or stock found for {normalizedPostalCode}. Online listings with
                provider-supplied shipping text appear below, but delivery to your postal area is not assumed.
              </p>
            ) : null}

            {CalgaryStoreOffers.length > 0 && (
                <section aria-labelledby="calgary-store-listings">
                  <h3 id="calgary-store-listings" className="font-medium">
                    Provider-reported local pickup or stock
                  </h3>
                  <p className="mb-3 text-xs text-muted-foreground">
                    These results include an explicit pickup or nearby-stock signal. Confirm it on the retailer page before proposing.
                  </p>
                  <ol className="grid gap-3 sm:grid-cols-2">
                    {CalgaryStoreOffers.map((offer, index) => (
                      <OfferCard key={offer.id} offer={offer} index={index} onPropose={startProposal} />
                    ))}
                  </ol>
                </section>
            )}

            {shippingOffers.length > 0 && (
              <section aria-labelledby="shipping-provider-listings">
                <h3 id="shipping-provider-listings" className="font-medium">
                  Provider says ships to Calgary (not local stock)
                </h3>
                <p className="mb-3 text-xs text-muted-foreground">
                  Confirm current delivery coverage and price on the retailer page.
                </p>
                <ol className="grid gap-3 sm:grid-cols-2">
                  {shippingOffers.map((offer, index) => (
                    <OfferCard key={offer.id} offer={offer} index={index} onPropose={startProposal} />
                  ))}
                </ol>
              </section>
            )}

            {onlineDeliveryOffers.length > 0 && (
              <section aria-labelledby="online-delivery-listings">
                <h3 id="online-delivery-listings" className="font-medium">
                  Online offers · Calgary delivery unverified
                </h3>
                <p className="mb-3 text-xs text-muted-foreground">
                  The provider lists delivery or shipping, but does not confirm it reaches {normalizedPostalCode}.
                  Check the retailer’s official product page.
                </p>
                <ol className="grid gap-3 sm:grid-cols-2">
                  {onlineDeliveryOffers.map((offer, index) => (
                    <OfferCard key={offer.id} offer={offer} index={index} onPropose={startProposal} />
                  ))}
                </ol>
              </section>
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
          <section className="rounded-2xl border border-accent/30 bg-accent/5 p-4" aria-labelledby="proposal-form-heading">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="proposal-form-heading" className="font-medium">Propose this for household review</h3>
                <p className="mt-1 text-sm text-muted-foreground">{proposalOffer.title}</p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setProposalOffer(null)}>Cancel</Button>
            </div>
            <label className="mt-4 block max-w-xs space-y-1 text-sm font-medium" htmlFor="input-proposal-estimate">
              <span>Estimated household total (CAD)</span>
              <Input
                id="input-proposal-estimate"
                data-testid="input-proposal-estimate"
                inputMode="decimal"
                placeholder="e.g. 8.99"
                value={estimatedCad}
                onChange={(event) => {
                  setEstimatedCad(event.target.value);
                  setProposalKey(crypto.randomUUID());
                }}
                aria-invalid={estimatedCad !== "" && parsedEstimate === null}
              />
            </label>
            <p className="mt-2 text-xs text-muted-foreground">
              {estimateBasis === "listing_price"
                ? "Prefilled from a provider listing explicitly marked CAD; local price, tax, delivery, and stock are unverified."
                : "Enter a household estimate in CAD. The provider price or currency is not being treated as a CAD quote."}
              {" "}Admin approval and simulated-only purchase recording still apply.
            </p>
            {estimatedCad !== "" && parsedEstimate === null && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                Enter a positive CAD amount with at most two decimal places.
              </p>
            )}
            <Button
              type="button"
              className="mt-4 rounded-full"
              disabled={createProposal.isPending || parsedEstimate === null}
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
