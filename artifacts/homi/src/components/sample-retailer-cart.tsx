import { useEffect, useMemo, useRef, useState } from "react";
import {
  getListPurchasesQueryKey,
  useCreatePurchaseProposal,
  type InventoryItem,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowRight, Minus, Plus, ShoppingBasket, Store, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/util";
import {
  changeSampleRetailer,
  createSampleCartLine,
  isLowStockItem,
  restoreSampleCart,
  sampleCartTotalCents,
  sampleLineProposal,
  SAMPLE_RETAILERS,
  type SampleCartLine,
  type SampleRetailer,
} from "@/lib/sample-retailer-cart";

const cad = (cents: number) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(cents / 100);

export function SampleRetailerCart({
  householdId,
  userId,
  inventory,
  onClose,
}: {
  householdId: string;
  userId: string;
  inventory: InventoryItem[];
  onClose: () => void;
}) {
  const eligible = useMemo(() => inventory.filter(isLowStockItem), [inventory]);
  const storageKey = `homi.sample-cart:${householdId}:${userId}`;
  const [lines, setLines] = useState<SampleCartLine[]>(() => {
    try {
      const stored = sessionStorage.getItem(storageKey);
      return restoreSampleCart(stored ? JSON.parse(stored) : null, inventory);
    } catch {
      return restoreSampleCart(null, inventory);
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const clearSavedCart = useRef(false);
  const createProposal = useCreatePurchaseProposal();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const totalCents = sampleCartTotalCents(lines);
  const remaining = lines.filter((line) => !line.submitted);
  const remainingTotalCents = sampleCartTotalCents(remaining);
  const visibleTotalCents = remaining.length < lines.length ? remainingTotalCents : totalCents;
  const browseLines = useMemo(() => {
    const inCart = new Set(lines.map((line) => line.itemId));
    return eligible.filter((item) => !inCart.has(item.id)).map((item) => createSampleCartLine(item));
  }, [eligible, lines]);

  const addLine = (line: SampleCartLine) => {
    setLines((current) => current.some((entry) => entry.itemId === line.itemId) ? current : [...current, line]);
  };

  useEffect(() => {
    try {
      if (clearSavedCart.current) {
        sessionStorage.removeItem(storageKey);
      } else if (lines.length > 0) {
        sessionStorage.setItem(storageKey, JSON.stringify(lines));
      } else {
        sessionStorage.removeItem(storageKey);
      }
    } catch {
      // The in-memory cart remains usable if this browser blocks session storage.
    }
  }, [lines, storageKey]);

  const changeCount = (itemId: string, delta: number) => {
    setLines((current) => current.map((line) => {
      if (line.itemId !== itemId || line.submitted) return line;
      const next = Math.max(1, Math.min(100, line.packageCount + delta));
      if (next === line.packageCount) return line;
      return { ...line, packageCount: next, idempotencyKey: crypto.randomUUID(), failedMessage: undefined };
    }));
  };

  const submitCart = async () => {
    if (submitting || remaining.length === 0) return;
    setSubmitting(true);
    const failures = new Map<string, string>();
    for (const line of remaining) {
      const data = sampleLineProposal(line);
      try {
        await createProposal.mutateAsync({ householdId, data });
        setLines((current) => current.map((entry) =>
          entry.itemId === line.itemId ? { ...entry, submitted: true, failedMessage: undefined } : entry,
        ));
      } catch (error) {
        failures.set(line.itemId, errMsg(error));
        setLines((current) => current.map((entry) =>
          entry.itemId === line.itemId ? { ...entry, failedMessage: errMsg(error) } : entry,
        ));
      }
    }
    if (failures.size === 0) {
      clearSavedCart.current = true;
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        // The proposals have already been saved; session storage is only a convenience.
      }
    }
    setSubmitting(false);
    await queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey(householdId) });
    if (failures.size > 0) {
      toast({
        title: `${remaining.length - failures.size} of ${remaining.length} proposals sent`,
        description: "Successful lines are safely retained. Retry the remaining lines; their request keys are unchanged.",
        variant: "destructive",
      });
      return;
    }
    toast({
      title: "Proposals sent for household review",
      description: "Illustrative estimates only. No order, payment, or inventory change was made.",
      variant: "success",
    });
    onClose();
    setLocation("/purchases");
  };

  const removeLine = (itemId: string) =>
    setLines((current) => current.filter((line) => line.itemId !== itemId));

  return (
    <Dialog open onOpenChange={(open) => !open && !submitting && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl p-0 sm:max-w-3xl [&>button:last-child]:hidden">
        <div className="border-b border-border bg-secondary/45 px-5 py-6 sm:px-8">
          <DialogHeader className="text-left">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">A household estimate</p>
            <DialogTitle className="mt-1 flex items-center gap-2 font-display text-3xl">
              <ShoppingBasket className="h-6 w-6 text-primary" aria-hidden="true" /> Sample restock cart
            </DialogTitle>
            <DialogDescription className="max-w-xl leading-relaxed">
              A simple way to turn low-stock essentials into separate proposals for your household to review.
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="space-y-5 px-5 py-5 sm:px-8">
          <div className="rounded-2xl border border-accent/30 bg-accent/10 p-4 text-sm leading-relaxed" data-testid="status-sample-disclaimer">
            <strong>Illustrative sample catalog only.</strong> Every product and price below is made up for demonstration,
            not a real quote or offer. Stock, delivery, tax, and shipping are not represented or verified.
          </div>

          {eligible.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center" data-testid="status-cart-empty">
              <Store className="mx-auto h-7 w-7 text-accent" aria-hidden="true" />
              <h3 className="mt-3 font-display text-xl font-semibold">Your shelf is in good shape</h3>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                Sample cart lines only appear for essentials at or below their low-stock threshold.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {lines.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-border bg-card px-4 py-5 text-sm text-muted-foreground">
                  Choose a low-stock essential below to add it to your sample cart.
                </p>
              ) : (
                <ul className="space-y-3" aria-label="Sample cart items">
                  {lines.map((line) => (
                    <li key={line.itemId} className={`rounded-2xl border p-4 transition-opacity ${line.submitted ? "border-primary/25 bg-primary/5 opacity-75" : "border-border bg-card"}`} data-testid={`card-sample-cart-${line.itemId}`}>
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold">{line.itemName}</h3>
                            {line.submitted && <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary" data-testid={`status-sample-line-${line.itemId}`}>Proposal sent</span>}
                          </div>
                          <p className="mt-1 text-sm text-muted-foreground">{line.sampleTitle}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{line.samplePackageDescription}</p>
                          <p className="mt-2 text-xs font-medium text-accent">Illustrative sample price · {cad(line.samplePriceCents)} CAD per package</p>
                          <label className="mt-3 block max-w-xs space-y-1 text-xs font-medium text-muted-foreground" htmlFor={`retailer-${line.itemId}`}>
                            <span>Sample retailer</span>
                            <select
                              id={`retailer-${line.itemId}`}
                              data-testid={`select-sample-retailer-${line.itemId}`}
                              value={line.retailer}
                              disabled={submitting || line.submitted}
                              onChange={(event) => setLines((current) => current.map((entry) => entry.itemId === line.itemId ? changeSampleRetailer(entry, event.target.value as SampleRetailer) : entry))}
                              className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground"
                            >
                              {Object.keys(SAMPLE_RETAILERS).map((retailer) => <option key={retailer} value={retailer}>{retailer}</option>)}
                            </select>
                          </label>
                          <a
                            href={line.retailerSearchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                            data-testid={`link-retailer-search-${line.itemId}`}
                          >
                            Search retailer · not a verified product listing
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
                        <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                          <div className="flex items-center gap-2 rounded-full border border-border bg-background p-1">
                            <Button type="button" variant="ghost" size="icon" aria-label={`Remove one package of ${line.itemName}`} data-testid={`button-package-minus-${line.itemId}`} disabled={submitting || line.submitted || line.packageCount <= 1} onClick={() => changeCount(line.itemId, -1)} className="h-8 w-8 rounded-full"><Minus className="h-3.5 w-3.5" /></Button>
                            <span className="min-w-16 text-center text-xs font-medium" data-testid={`text-package-count-${line.itemId}`}>{line.packageCount} {line.packageCount === 1 ? "package" : "packages"}</span>
                            <Button type="button" variant="ghost" size="icon" aria-label={`Add one package of ${line.itemName}`} data-testid={`button-package-plus-${line.itemId}`} disabled={submitting || line.submitted || line.packageCount >= 100} onClick={() => changeCount(line.itemId, 1)} className="h-8 w-8 rounded-full"><Plus className="h-3.5 w-3.5" /></Button>
                          </div>
                          <div className="text-right">
                            <p className="font-mono text-lg font-semibold" data-testid={`text-line-estimate-${line.itemId}`}>{cad(line.samplePriceCents * line.packageCount)}</p>
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">sample estimate</p>
                          </div>
                          <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" data-testid={`button-remove-line-${line.itemId}`} disabled={submitting || line.submitted} onClick={() => removeLine(line.itemId)}><Trash2 className="h-3.5 w-3.5" /><span className="sr-only">Remove {line.itemName}</span></Button>
                        </div>
                      </div>
                      {line.failedMessage && (
                        <p role="alert" className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid={`status-line-error-${line.itemId}`}>
                          Proposal not sent: {line.failedMessage}. Its retry key is saved.
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {browseLines.length > 0 && (
                <section aria-label="Available low-stock sample products">
                  <h3 className="mb-3 font-display text-lg font-semibold">Add a low-stock essential</h3>
                  <ul className="space-y-2">
                    {browseLines.map((line) => (
                      <li key={line.itemId} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{line.itemName}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {line.samplePackageDescription} · sample from {line.retailer}
                          </p>
                          <p className="mt-1 text-xs font-medium text-accent">Illustrative estimate · {cad(line.samplePriceCents)} CAD</p>
                        </div>
                        <Button type="button" variant="outline" className="rounded-full" data-testid={`button-add-sample-${line.itemId}`} disabled={submitting} onClick={() => addLine(line)}>
                          <Plus className="mr-1.5 h-4 w-4" />Add to cart
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {lines.length > 0 && (
            <div className="rounded-2xl bg-primary px-5 py-4 text-primary-foreground">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.14em] opacity-75">
                    {remaining.length === 0 ? "Submitted sample estimate" : remaining.length < lines.length ? "Remaining proposal estimate" : "Estimated cart subtotal"}
                  </p>
                  <p className="mt-1 font-mono text-2xl font-semibold" data-testid="text-cart-subtotal">{cad(visibleTotalCents)} CAD</p>
                </div>
                <p className="max-w-48 text-right text-xs leading-relaxed opacity-80">A household estimate only. No tax, shipping, or delivery calculation.</p>
              </div>
              {remaining.length > 0 && remaining.length < lines.length && (
                <p className="mt-2 text-xs opacity-80">Already-sent proposal estimates are excluded from this amount.</p>
              )}
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="status-cart-proposal-impact">
            Submitting creates one independent proposal per line, using the household estimate basis. It does not record a simulated purchase, charge Stripe, or change inventory.
          </p>
        </div>

        <DialogFooter className="border-t border-border px-5 py-4 sm:px-8">
          <Button type="button" variant="ghost" className="rounded-full" data-testid="button-close-sample-cart" disabled={submitting} onClick={onClose}>Close</Button>
          <Button type="button" className="rounded-full" data-testid="button-submit-sample-cart" disabled={submitting || remaining.length === 0 || !householdId} onClick={() => void submitCart()}>
            {submitting
              ? "Sending proposals…"
              : remaining.length === 0
                ? "All proposals sent"
                : remaining.length < lines.length
                  ? `Retry ${remaining.length} remaining`
                  : `Send ${remaining.length} proposals`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
