import { MapPinOff, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type ProductSearchItem = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  lowThreshold: number;
  suggestedAdd?: number | null;
};

export function ProductOffersDialog({
  item,
  onClose,
}: {
  householdId: string;
  item: ProductSearchItem;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="rounded-3xl sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-2xl">
            <ShoppingBag className="h-5 w-5 text-accent" aria-hidden="true" />
            Local offer search paused
          </DialogTitle>
          <DialogDescription>
            Homi is hiding product listings until it can verify the postal area
            and the specific retailer branch.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-2xl bg-secondary/50 p-4">
            <p className="font-medium">{item.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">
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

          <div
            role="status"
            aria-live="polite"
            data-testid="status-local-offers-unavailable"
            className="flex gap-3 rounded-2xl border border-border p-4 text-sm"
          >
            <MapPinOff className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
            <div className="space-y-2">
              <p>
                SerpApi uses a postal code as a search hint, but its listings do
                not identify a branch postal code or confirm that the product is
                stocked there. Homi will not show those broader listings as
                local offers.
              </p>
              <p className="text-muted-foreground">
                No SerpApi search was made, and no monthly search was used.
                Postal-code verification and exact branch offers will remain
                unavailable until a suitable data source is connected.
              </p>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            className="rounded-full"
            onClick={onClose}
            data-testid="button-close-local-offers"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
