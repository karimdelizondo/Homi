import { useEffect, useRef, useState } from "react";
import { Check, PackagePlus, Sparkles } from "lucide-react";
import { useCreateItem, type InventoryItem } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/util";
import {
  clampHouseholdSize,
  createStarterPackDrafts,
  getStarterPackCandidates,
  isStarterPackDraftValid,
  isStarterPackItemTracked,
  processStarterPackBatch,
  updateDraftForHouseholdSize,
  type StarterPackDraft,
} from "@/lib/household-starter-pack";

type Props = {
  householdId: string;
  inventory: InventoryItem[];
  memberCount: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
};

export function StarterPackDialog({ householdId, inventory, memberCount, open, onOpenChange, onCreated }: Props) {
  const create = useCreateItem();
  const { toast } = useToast();
  const [householdSize, setHouseholdSize] = useState(1);
  const [drafts, setDrafts] = useState<StarterPackDraft[]>([]);
  const [addedIds, setAddedIds] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const requestKeys = useRef(new Map<string, { payload: string; key: string }>());

  useEffect(() => {
    if (!open) return;
    const defaultSize = clampHouseholdSize(memberCount ?? 1);
    setHouseholdSize(defaultSize);
    setDrafts(createStarterPackDrafts(defaultSize, inventory, householdId));
    setAddedIds(new Set());
    setErrors({});
    requestKeys.current.clear();
  }, [open, householdId]); // initialize once per household opening

  const close = (nextOpen: boolean) => {
    if (submittingRef.current) return;
    onOpenChange(nextOpen);
  };

  const updateDraft = (id: string, updater: (draft: StarterPackDraft) => StarterPackDraft) => {
    setDrafts((current) => current.map((draft) => draft.definition.id === id ? updater(draft) : draft));
  };

  const changeSize = (next: number) => {
    const size = clampHouseholdSize(next);
    setHouseholdSize(size);
    setDrafts((current) => current.map((draft) => updateDraftForHouseholdSize(draft, size)));
  };

  const tracked = (draft: StarterPackDraft) =>
    addedIds.has(draft.definition.id) || isStarterPackItemTracked(draft.definition, inventory, householdId);

  const submit = async () => {
    if (submittingRef.current) return;
    const selected = getStarterPackCandidates(drafts, inventory, householdId, addedIds);
    if (!selected.length) {
      toast({ title: "Choose an essential", description: "Select at least one item that is not already tracked." });
      return;
    }
    const invalid = selected.find((draft) => !isStarterPackDraftValid(draft));
    if (invalid) {
      setErrors((current) => ({ ...current, [invalid.definition.id]: "Use valid quantities (up to three decimals), with the low threshold no higher than the restock target." }));
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrors({});
    const result = await processStarterPackBatch(selected, async (draft) => {
      const { definition } = draft;
      const payload = JSON.stringify({
        householdId,
        name: definition.name,
        category: definition.category,
        quantity: draft.actualQuantity,
        unit: definition.unit,
        lowThreshold: draft.lowThreshold,
        parLevel: draft.parLevel,
        runningLow: false,
      });
      const prior = requestKeys.current.get(definition.id);
      const requestKey = prior?.payload === payload ? prior.key : crypto.randomUUID();
      requestKeys.current.set(definition.id, { payload, key: requestKey });
      await create.mutateAsync({
        householdId,
        data: {
          name: definition.name,
          category: definition.category,
          quantity: draft.actualQuantity,
          unit: definition.unit,
          lowThreshold: draft.lowThreshold,
          parLevel: draft.parLevel,
          runningLow: false,
          idempotencyKey: requestKey,
        },
      });
      requestKeys.current.delete(definition.id);
    });
    const created = result.createdIds;
    const failed = result.failures.map((failure) => failure.id);
    if (result.failures.length) {
      setErrors((current) => ({
        ...current,
        ...Object.fromEntries(result.failures.map(({ id, error }) => [id, errMsg(error)])),
      }));
    }
    if (created.length) {
      setAddedIds((current) => new Set([...current, ...created]));
      onCreated();
    }
    submittingRef.current = false;
    setSubmitting(false);

    if (created.length && !failed.length) {
      toast({
        title: `${created.length} ${created.length === 1 ? "essential" : "essentials"} added`,
        description: "The shelf now shows the actual quantities you entered.",
        variant: "success",
      });
      onOpenChange(false);
    } else if (created.length) {
      toast({
        title: `${created.length} added; ${failed.length} need attention`,
        description: "Successful items are saved. Review the highlighted items and retry only those.",
        variant: "success",
      });
    } else {
      toast({
        title: "Starter pack could not be added",
        description: "No items were saved. Review the highlighted errors and try again.",
        variant: "destructive",
      });
    }
  };

  const actualMembers = memberCount ?? 0;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92dvh] overflow-hidden rounded-3xl p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-border/70 px-5 pb-4 pt-6 sm:px-7">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-primary"><PackagePlus className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <DialogTitle className="font-display text-2xl">Set up your shelf</DialogTitle>
              <DialogDescription className="mt-1.5 max-w-xl">
                Optional shared essentials with editable, illustrative restock targets. Suggested targets are not consumption measurements or current stock.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto px-5 py-4 sm:px-7">
          <section className="rounded-2xl border border-border bg-secondary/45 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1.5">
                <Label htmlFor="starter-household-size">Planning for</Label>
                <select
                  id="starter-household-size"
                  data-testid="select-starter-household-size"
                  value={householdSize}
                  disabled={submitting}
                  onChange={(event) => changeSize(Number(event.target.value))}
                  className="h-10 w-40 rounded-xl border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {[1, 2, 3, 4, 5].map((size) => <option key={size} value={size}>{size} {size === 1 ? "person" : "people"}</option>)}
                </select>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground" data-testid="text-starter-membership">
                Current membership: {memberCount === null ? "not loaded" : `${actualMembers} ${actualMembers === 1 ? "member" : "members"}`}. Planning size only changes suggested targets; it does not add or remove members.
              </p>
            </div>
          </section>

          <div className="flex items-start gap-2 rounded-xl border border-primary/15 bg-primary/5 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p>New items start at <strong className="text-foreground">0 actual quantity</strong>. Enter a count only if you have checked what is physically on the shelf. You can skip or edit every suggestion.</p>
          </div>

          <div className="space-y-3">
            {drafts.map((draft) => {
              const { definition } = draft;
              const alreadyTracked = tracked(draft);
              const valid = isStarterPackDraftValid(draft);
              return (
                <fieldset key={definition.id} data-testid={`starter-item-${definition.id}`} disabled={submitting} className="min-w-0 rounded-2xl border border-border/80 bg-card p-4 shadow-sm">
                  <legend className="sr-only">{definition.name}</legend>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <label className="flex min-w-0 items-start gap-3">
                      <input
                        type="checkbox"
                        data-testid={`checkbox-starter-${definition.id}`}
                        checked={alreadyTracked || draft.selected}
                        disabled={alreadyTracked || submitting}
                        onChange={(event) => updateDraft(definition.id, (current) => ({ ...current, selected: event.target.checked }))}
                        className="mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <span>
                        <span className="block font-medium">{definition.name}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{definition.category} · {definition.unit}</span>
                      </span>
                    </label>
                    {alreadyTracked && <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground"><Check className="h-3.5 w-3.5" aria-hidden="true" />Already tracked</span>}
                  </div>
                  {!alreadyTracked && draft.selected && (
                    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor={`starter-quantity-${definition.id}`} className="text-xs">Actual on shelf</Label>
                        <Input id={`starter-quantity-${definition.id}`} data-testid={`input-starter-quantity-${definition.id}`} type="number" min="0" max="100000" step="0.001" value={Number.isFinite(draft.actualQuantity) ? draft.actualQuantity : ""}
                          onChange={(event) => updateDraft(definition.id, (current) => ({ ...current, actualQuantity: event.target.value === "" ? Number.NaN : Number(event.target.value) }))} />
                        <span className="block text-[11px] text-muted-foreground">Starts at zero</span>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`starter-low-${definition.id}`} className="text-xs">Flag low at</Label>
                        <Input id={`starter-low-${definition.id}`} data-testid={`input-starter-low-${definition.id}`} type="number" min="0" max="100000" step="0.001" value={Number.isFinite(draft.lowThreshold) ? draft.lowThreshold : ""}
                          onChange={(event) => updateDraft(definition.id, (current) => ({ ...current, lowThreshold: event.target.value === "" ? Number.NaN : Number(event.target.value), thresholdEdited: true }))} />
                      </div>
                      <div className="col-span-2 space-y-1.5 sm:col-span-1">
                        <Label htmlFor={`starter-target-${definition.id}`} className="text-xs">Restock target</Label>
                        <Input id={`starter-target-${definition.id}`} data-testid={`input-starter-target-${definition.id}`} type="number" min="0" max="100000" step="0.001" value={Number.isFinite(draft.parLevel) ? draft.parLevel : ""}
                          onChange={(event) => updateDraft(definition.id, (current) => ({ ...current, parLevel: event.target.value === "" ? Number.NaN : Number(event.target.value), targetEdited: true }))} />
                      </div>
                    </div>
                  )}
                  {errors[definition.id] && <p role="alert" data-testid={`text-starter-error-${definition.id}`} className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">{errors[definition.id]}</p>}
                  {!alreadyTracked && draft.selected && !valid && !errors[definition.id] && <p className="mt-2 text-xs text-destructive">Check the quantities and keep the low threshold at or below the target.</p>}
                </fieldset>
              );
            })}
          </div>
        </div>
        <DialogFooter className="border-t border-border/70 bg-background/95 px-5 py-4 sm:px-7">
          <Button type="button" variant="ghost" disabled={submitting} onClick={() => close(false)}>Cancel</Button>
          <Button type="button" data-testid="button-add-starter-pack" disabled={submitting || !drafts.some((draft) => draft.selected && !tracked(draft))}
            onClick={() => void submit()} className="rounded-full">
            {submitting ? "Adding selected items…" : "Add selected essentials"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
