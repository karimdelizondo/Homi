import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bath, Brush, Droplets, Minus, MoreHorizontal, Package, Pencil, Plus, Shirt, ShoppingBag, Sparkles, Trash2, Utensils } from 'lucide-react';
import {
  useCreateItem, useUpdateItem, useDeleteItem, useConsumeItem,
  getListInventoryQueryKey, getGetSummaryQueryKey, getListActivityQueryKey,
  type InventoryItem, type ItemInputCategory,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { CATEGORIES, errMsg, fmtQty, health, isConflict } from '@/lib/util';
import { HealthChip, Meter } from '@/components/homi';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { playSound } from '@/lib/sound-effects';

export function useInvalidateHousehold(hid: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: getListInventoryQueryKey(hid) });
    void qc.invalidateQueries({ queryKey: getGetSummaryQueryKey(hid) });
    void qc.invalidateQueries({ queryKey: getListActivityQueryKey(hid) });
  };
}

type CardProps = {
  item: InventoryItem;
  readOnly?: boolean;
  onEdit?: () => void;
  onConsume?: () => void;
  onDelete?: () => void;
  onToggleLow?: () => void;
  onSearchOffers?: () => void;
  onCreateRestockDraft?: () => void;
  restockDraftPending?: boolean;
  toggling?: boolean;
  index?: number;
};

export function ItemCard({ item, readOnly, onEdit, onConsume, onDelete, onToggleLow, onSearchOffers, onCreateRestockDraft, restockDraftPending, toggling, index = 0 }: CardProps) {
  const h = health(item);
  const category = item.category.trim().toLowerCase();
  const itemName = item.name.trim().toLowerCase();
  const ItemIcon = /sponge|scrubber/.test(itemName)
    ? Brush
    : /dish soap|detergent|laundry soap|cleaner/.test(itemName)
      ? Droplets
      : /trash bag|garbage bag/.test(itemName)
        ? Trash2
        : /toilet paper|paper towel/.test(itemName)
          ? Package
          : category === 'kitchen' ? Utensils : category === 'bathroom' ? Bath : category === 'laundry' ? Shirt : category === 'cleaning' ? Sparkles : Package;
  const statusBorder = h === 'out' ? 'border-destructive/30 bg-destructive/[0.025]' : h === 'low' ? 'border-[hsl(var(--warn)/.38)] bg-[hsl(var(--warn)/.025)]' : 'border-card-border bg-card';
  const previousQuantity = useRef(item.quantity);
  const [quantityChanged, setQuantityChanged] = useState(false);
  const [restocked, setRestocked] = useState(false);
  useEffect(() => {
    const previous = previousQuantity.current;
    previousQuantity.current = item.quantity;
    if (previous === item.quantity) return;
    setQuantityChanged(true);
    setRestocked(item.quantity > previous);
    const timeout = window.setTimeout(() => {
      setQuantityChanged(false);
      setRestocked(false);
    }, 760);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [item.quantity]);
  return (
    <div id={`inventory-item-${encodeURIComponent(item.id)}`} data-testid={`card-item-${item.id}`} className={`homi-surface rise scroll-mt-24 group flex flex-col rounded-2xl border p-5 shadow-sm transition-colors duration-200 ${statusBorder} ${restocked ? 'restock-highlight' : ''}`} style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
           <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${h === 'out' ? 'bg-destructive/10 text-destructive' : h === 'low' ? 'bg-[hsl(var(--warn)/.14)] text-[hsl(30_70%_34%)] dark:text-[hsl(var(--warn))]' : 'bg-secondary text-primary'}`}>
            <ItemIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{item.category}</p>
            <h3 data-testid={`text-item-name-${item.id}`} className="mt-0.5 truncate text-lg font-semibold">{item.name}</h3>
          </div>
        </div>
        {!readOnly && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
               <Button data-testid={`button-menu-${item.id}`} variant="ghost" size="icon" aria-label={`Actions for ${item.name}`} title={`Actions for ${item.name}`} className="-mr-2 -mt-1 h-10 w-10"><MoreHorizontal className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onSearchOffers && <DropdownMenuItem data-testid={`button-offers-${item.id}`} onClick={onSearchOffers}><ShoppingBag className="mr-2 h-3.5 w-3.5" />Compare retailer listings</DropdownMenuItem>}
              <DropdownMenuItem data-testid={`button-edit-${item.id}`} onClick={onEdit}><Pencil className="mr-2 h-3.5 w-3.5" />Edit</DropdownMenuItem>
              <DropdownMenuItem data-testid={`button-delete-${item.id}`} onClick={onDelete} className="text-destructive"><Trash2 className="mr-2 h-3.5 w-3.5" />Remove</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="mt-4 flex items-baseline gap-1.5">
        <span data-testid={`text-qty-${item.id}`} aria-live="polite" aria-atomic="true" className={`font-display inline-block text-4xl font-semibold ${quantityChanged ? 'quantity-changed' : ''}`}>{fmtQty(item.quantity)}</span>
        <span className="text-sm text-muted-foreground">{item.unit}</span>
        <span className="ml-auto"><HealthChip h={h} /></span>
      </div>
      <div className="mt-3"><Meter quantity={item.quantity} threshold={item.lowThreshold} h={h} /></div>
      <p className="mt-2 text-xs text-muted-foreground">Low at {fmtQty(item.lowThreshold)} {item.unit}</p>
      {!readOnly && onCreateRestockDraft && h !== 'ok' && item.parLevel > item.quantity && (
        <Button
          data-testid={`button-agent-restock-${item.id}`}
          type="button"
          variant="outline"
          size="sm"
          className="mt-3 w-full rounded-full"
          disabled={restockDraftPending}
          onClick={onCreateRestockDraft}
        >
          <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {restockDraftPending ? 'Preparing draft…' : 'Create restock draft'}
        </Button>
      )}
      {!readOnly && (
        <div className="mt-4 flex items-center gap-2 border-t border-border pt-4">
          <Button data-testid={`button-consume-${item.id}`} size="sm" className="rounded-full" disabled={item.quantity <= 0} onClick={onConsume}>
            <Minus className="mr-1 h-3.5 w-3.5" />Use some
          </Button>
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            Flag low
            <Switch data-testid={`switch-low-${item.id}`} checked={item.runningLow} disabled={toggling} onCheckedChange={onToggleLow} />
          </label>
        </div>
      )}
    </div>
  );
}

type Draft = { name: string; category: ItemInputCategory; quantity: string; unit: string; lowThreshold: string; parLevel: string; runningLow: boolean };
const blank: Draft = { name: '', category: 'Kitchen', quantity: '1', unit: 'units', lowThreshold: '1', parLevel: '2', runningLow: false };

export function ItemDialog({ hid, open, onOpenChange, item }: { hid: string; open: boolean; onOpenChange: (o: boolean) => void; item?: InventoryItem | null }) {
  const [d, setD] = useState<Draft>(blank);
  const [parTouched, setParTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const create = useCreateItem();
  const creationRequest = useRef<{ payload: string; key: string } | null>(null);
  const update = useUpdateItem();
  const invalidate = useInvalidateHousehold(hid);
  const { toast } = useToast();
  const { session } = useAuth();
  useEffect(() => {
    if (!open) return;
    setErr(null);
    setParTouched(Boolean(item));
    setD(item ? { name: item.name, category: (CATEGORIES as readonly string[]).includes(item.category) ? (item.category as ItemInputCategory) : 'Other', quantity: String(item.quantity), unit: item.unit, lowThreshold: String(item.lowThreshold), parLevel: String(item.parLevel), runningLow: item.runningLow } : blank);
  }, [open, item]);

  const q = Number(d.quantity), t = Number(d.lowThreshold), p = Number(d.parLevel);
  const valid = d.name.trim().length > 0 && d.name.length <= 80 && d.unit.trim().length > 0 && d.unit.length <= 24 && d.quantity !== '' && q >= 0 && q <= 100000 && d.lowThreshold !== '' && t >= 0 && t <= 100000 && d.parLevel !== '' && p >= 0 && p <= 100000;
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    setErr(null);
    const base = { name: d.name.trim(), category: d.category, quantity: q, unit: d.unit.trim(), lowThreshold: t, parLevel: p, runningLow: d.runningLow };
    const done = { onSuccess: () => {
      invalidate();
      onOpenChange(false);
      if (item && base.quantity > item.quantity) {
        playSound('restock', session?.user.id ?? null, { eventKey: `manual-restock:${hid}:${item.id}:${item.version}:${base.quantity}` });
      }
      toast({
        title: item ? `${base.name} updated` : `${base.name} is on the shelf`,
        description: item ? `${fmtQty(base.quantity)} ${base.unit} now on the shelf.` : 'Added to your shared household inventory.',
        variant: 'success',
      });
    }, onError: (e: unknown) => {
      if (isConflict(e)) invalidate();
      playSound('error', session?.user.id ?? null, { eventKey: `item-save-error:${hid}:${item?.id ?? 'new'}:${creationRequest.current?.key ?? 'update'}` });
      setErr(isConflict(e) ? 'A roommate changed this item a moment ago. We refreshed it. Review and save again.' : errMsg(e));
    } };
    if (item) update.mutate({ householdId: hid, itemId: item.id, data: { ...base, version: item.version } }, done);
    else {
      const payload = JSON.stringify({ hid, ...base });
      if (creationRequest.current?.payload !== payload)
        creationRequest.current = { payload, key: crypto.randomUUID() };
      create.mutate({ householdId: hid, data: { ...base, idempotencyKey: creationRequest.current.key } }, {
        ...done,
        onSuccess: () => { creationRequest.current = null; done.onSuccess(); },
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">{item ? `Edit ${item.name}` : 'Add an essential'}</DialogTitle>
          <DialogDescription>Shared with everyone in the household.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5"><Label>Name</Label><Input data-testid="input-item-name" value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Dish soap" autoFocus /></div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button type="button" key={c} data-testid={`button-category-${c}`} onClick={() => setD({ ...d, category: c })}
                  className={cn('rounded-full border px-3 py-1 text-sm transition', d.category === c ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-secondary')}>{c}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1.5"><Label>Quantity</Label><Input data-testid="input-item-quantity" type="number" min={0} step="any" value={d.quantity} onChange={(e) => setD({ ...d, quantity: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Unit</Label><Input data-testid="input-item-unit" value={d.unit} maxLength={24} onChange={(e) => setD({ ...d, unit: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Low at</Label><Input data-testid="input-item-threshold" type="number" min={0} step="any" value={d.lowThreshold} onChange={(e) => {
              const lowThreshold = e.target.value;
              setD((current) => ({
                ...current,
                lowThreshold,
                ...(parTouched ? {} : { parLevel: String(Math.min(100000, Math.max(Number(lowThreshold) * 2, Number(lowThreshold) + 1))) }),
              }));
            }} /></div>
            <div className="space-y-1.5"><Label>Restock to</Label><Input data-testid="input-item-par-level" type="number" min={0} step="any" value={d.parLevel} onChange={(e) => {
              setParTouched(true);
              setD({ ...d, parLevel: e.target.value });
            }} /></div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">Default target is twice the low-stock threshold. You can adjust it for this item.</p>
          <label className="flex items-center justify-between rounded-xl bg-secondary/60 px-4 py-3 text-sm">
            Flag as running low now
            <Switch data-testid="switch-item-low" checked={d.runningLow} onCheckedChange={(v) => setD({ ...d, runningLow: v })} />
          </label>
          {err && <p data-testid="text-item-error" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button data-testid="button-save-item" type="submit" disabled={!valid || pending}>{pending ? 'Saving...' : item ? 'Save changes' : 'Add to shelf'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConsumeDialog({ hid, item, onClose }: { hid: string; item: InventoryItem | null; onClose: () => void }) {
  const [amount, setAmount] = useState('1');
  const [err, setErr] = useState<string | null>(null);
  const key = useRef<string>('');
  const consume = useConsumeItem();
  const invalidate = useInvalidateHousehold(hid);
  const { toast } = useToast();
  const { session } = useAuth();
  useEffect(() => {
    if (item) { key.current = crypto.randomUUID(); setAmount(item.quantity >= 1 ? '1' : String(item.quantity)); setErr(null); }
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return null;
  const n = Number(amount);
  const over = n > item.quantity;
  const valid = amount !== '' && n > 0 && !over;
  const step = (dx: number) => setAmount(String(Math.max(0, Math.min(item.quantity, (Number(amount) || 0) + dx))));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    consume.mutate({ householdId: hid, itemId: item.id, data: { amount: n, idempotencyKey: key.current } }, {
      onSuccess: () => {
        invalidate();
        playSound('consume', session?.user.id ?? null, { eventKey: `consume:${hid}:${item.id}:${key.current}` });
        toast({ title: `Used ${fmtQty(n)} ${item.unit} of ${item.name}`, description: 'Your household shelf has been updated.', variant: 'success' });
        onClose();
      },
      onError: (e) => {
        invalidate();
        playSound('error', session?.user.id ?? null, { eventKey: `consume-error:${hid}:${item.id}:${key.current}` });
        setErr(errMsg(e));
      },
    });
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-3xl sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Use {item.name}</DialogTitle>
          <DialogDescription>{fmtQty(item.quantity)} {item.unit} on the shelf. Your roommates will see this.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex items-center justify-center gap-3">
            <Button type="button" variant="outline" size="icon" className="h-12 w-12 rounded-full" onClick={() => step(-1)} data-testid="button-amount-minus"><Minus className="h-4 w-4" /></Button>
            <Input data-testid="input-consume-amount" type="number" step="any" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className="font-display h-16 w-28 text-center text-3xl" />
            <Button type="button" variant="outline" size="icon" className="h-12 w-12 rounded-full" onClick={() => step(1)} data-testid="button-amount-plus"><Plus className="h-4 w-4" /></Button>
          </div>
          {over && <p className="text-center text-sm text-destructive">Only {fmtQty(item.quantity)} {item.unit} left.</p>}
          {err && <p data-testid="text-consume-error" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
          <Button data-testid="button-confirm-consume" type="submit" className="w-full rounded-full" disabled={!valid || consume.isPending}>{consume.isPending ? 'Logging...' : `Log ${amount || 0} ${item.unit}`}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteDialog({ hid, item, onClose }: { hid: string; item: InventoryItem | null; onClose: () => void }) {
  const del = useDeleteItem();
  const invalidate = useInvalidateHousehold(hid);
  const { toast } = useToast();
  const { session } = useAuth();
  return (
    <AlertDialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="rounded-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-display text-2xl">Remove {item?.name}?</AlertDialogTitle>
          <AlertDialogDescription>It disappears from everyone's shelf. The activity log keeps a record.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction data-testid="button-confirm-delete" className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={del.isPending}
            onClick={(e) => {
              e.preventDefault();
              if (!item) return;
              del.mutate({ householdId: hid, itemId: item.id }, {
                onSuccess: () => { invalidate(); toast({ title: `${item.name} removed`, description: 'The change is reflected on your shared shelf.', variant: 'success' }); onClose(); },
                onError: (er) => {
                  playSound('error', session?.user.id ?? null, { eventKey: `item-delete-error:${hid}:${item.id}` });
                  toast({ title: 'Could not remove', description: errMsg(er), variant: 'destructive' });
                },
              });
            }}>{del.isPending ? 'Removing...' : 'Remove'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function useToggleLow(hid: string) {
  const update = useUpdateItem();
  const invalidate = useInvalidateHousehold(hid);
  const { toast } = useToast();
  const { session } = useAuth();
  return {
    pendingId: update.isPending ? update.variables?.itemId : undefined,
    toggle: (i: InventoryItem) => {
      const category = (CATEGORIES as readonly string[]).includes(i.category) ? (i.category as ItemInputCategory) : 'Other';
      update.mutate({ householdId: hid, itemId: i.id, data: { name: i.name, category, quantity: i.quantity, unit: i.unit, lowThreshold: i.lowThreshold, runningLow: !i.runningLow, version: i.version } }, {
        onSuccess: () => {
          invalidate();
          toast({
            title: i.runningLow ? `${i.name} is no longer flagged low` : `${i.name} flagged as running low`,
            variant: 'success',
          });
        },
        onError: (e) => {
          invalidate();
          playSound('error', session?.user.id ?? null, { eventKey: `low-flag-error:${hid}:${i.id}:${i.version}` });
          toast({ title: isConflict(e) ? 'Someone just changed this' : 'Could not update', description: isConflict(e) ? 'We refreshed it. Try again.' : errMsg(e), variant: 'destructive' });
        },
      });
    },
  };
}
