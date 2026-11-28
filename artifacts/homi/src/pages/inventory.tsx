import { useMemo, useRef, useState } from 'react';
import { PackagePlus, Plus, Search, ShoppingBasket } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useListInventory,
  getListInventoryQueryKey,
  getGetPurchasingAgentOverviewQueryKey,
  useListConsumptionEvents,
  getListConsumptionEventsQueryKey,
  useListMembers,
  getListMembersQueryKey,
  useCreateItem,
  useSubmitPurchasingAgentRequest,
  type InventoryItem,
  type ItemInput,
} from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { useHousehold } from '@/lib/household';
import { useAuth } from '@/lib/auth';
import { CATEGORIES, errCode, errMsg, health, usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { ItemCard, ItemDialog, ConsumeDialog, DeleteDialog, useToggleLow, useInvalidateHousehold } from '@/components/items';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { InventoryAgent } from '@/components/inventory-agent';
import { ProductOffersDialog } from '@/components/product-offers-dialog';
import { SampleRetailerCart } from '@/components/sample-retailer-cart';
import { StarterPackDialog } from '@/components/starter-pack-dialog';
import { UpcomingNeeds } from '@/components/upcoming-needs';

const SUGGESTED: ItemInput[] = [
  { name: 'Toilet paper', category: 'Bathroom', quantity: 0, unit: 'rolls', lowThreshold: 4 },
  { name: 'Dish soap', category: 'Kitchen', quantity: 0, unit: 'bottles', lowThreshold: 1 },
  { name: 'Laundry pods', category: 'Laundry', quantity: 0, unit: 'pods', lowThreshold: 8 },
  { name: 'Paper towel', category: 'Kitchen', quantity: 0, unit: 'rolls', lowThreshold: 1 },
  { name: 'Garbage bags', category: 'Cleaning', quantity: 0, unit: 'bags', lowThreshold: 5 },
  { name: 'Hand soap', category: 'Bathroom', quantity: 0, unit: 'bottles', lowThreshold: 1 },
];

type Filter = 'All' | 'Needs attention' | (typeof CATEGORIES)[number];

export default function Inventory() {
  usePageMeta('Shelf', 'Everything your household shares, with live stock levels.');
  const { session } = useAuth();
  const { current } = useHousehold();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const hid = current?.id ?? '';
  const invalidate = useInvalidateHousehold(hid);
  const inv = useListInventory(hid, { query: { enabled: !!hid, queryKey: getListInventoryQueryKey(hid), refetchInterval: 20000, refetchOnWindowFocus: true } });
  const consumption = useListConsumptionEvents(hid, { query: { enabled: !!hid, queryKey: getListConsumptionEventsQueryKey(hid), refetchOnWindowFocus: true } });
  const members = useListMembers(hid, { query: { enabled: !!hid, queryKey: getListMembersQueryKey(hid), refetchOnWindowFocus: true } });
  const [filter, setFilter] = useState<Filter>('All');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [consuming, setConsuming] = useState<InventoryItem | null>(null);
  const [deleting, setDeleting] = useState<InventoryItem | null>(null);
  const [offerItem, setOfferItem] = useState<InventoryItem | null>(null);
  const [sampleCartOpen, setSampleCartOpen] = useState(false);
  const [starterPackOpen, setStarterPackOpen] = useState(false);
  const low = useToggleLow(hid);
  const restockDraft = useSubmitPurchasingAgentRequest();
  const restockRequestKeys = useRef(new Map<string, string>());

  const createRestockDraft = (item: InventoryItem) => {
    if (!hid || restockDraft.isPending) return;
    const message = `Restock ${item.name} to its household target.`;
    const idempotencyKey = restockRequestKeys.current.get(item.id) ?? crypto.randomUUID();
    restockRequestKeys.current.set(item.id, idempotencyKey);
    restockDraft.mutate(
      {
        householdId: hid,
        data: { message, restockItemId: item.id, idempotencyKey },
      },
      {
        onSuccess: async (result) => {
          restockRequestKeys.current.delete(item.id);
          await queryClient.invalidateQueries({
            queryKey: getGetPurchasingAgentOverviewQueryKey(hid),
          });
          if (result.proposal) {
            toast({
              title: 'Restock draft ready for admin review',
              description: `${item.name}: Homi prepared a simulated proposal. Nothing was ordered.`,
              variant: 'success',
            });
            setLocation('/purchasing-agent');
          } else {
            toast({
              title: 'No matching sample product',
              description: `The Purchasing Agent could not find a suitable sample listing for ${item.name}; no proposal was created.`,
            });
          }
        },
        onError: async (error) => {
          const code = errCode(error);
          if (code === 'RESTOCK_DRAFT_EXISTS') {
            restockRequestKeys.current.delete(item.id);
            await queryClient.invalidateQueries({
              queryKey: getGetPurchasingAgentOverviewQueryKey(hid),
            });
            toast({
              title: 'A restock draft already exists',
              description: 'Opening the Purchasing Agent so you can review the existing proposal. No duplicate draft was created.',
            });
            setLocation('/purchasing-agent');
            return;
          }
          if (code === 'RESTOCK_ITEM_NOT_ELIGIBLE') {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: getListInventoryQueryKey(hid) }),
              queryClient.invalidateQueries({ queryKey: getGetPurchasingAgentOverviewQueryKey(hid) }),
            ]);
            toast({
              title: 'Shelf status changed',
              description: errMsg(error),
              variant: 'destructive',
            });
            return;
          }
          toast({
            title: 'Restock draft could not be prepared',
            description: errMsg(error),
            variant: 'destructive',
          });
        },
      },
    );
  };

  const items = useMemo(() => {
    const all = inv.data ?? [];
    return all
      .filter((i) => filter === 'All' || (filter === 'Needs attention' ? health(i) !== 'ok' : i.category === filter))
      .filter((i) => i.name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => ['out', 'low', 'ok'].indexOf(health(a)) - ['out', 'low', 'ok'].indexOf(health(b)) || a.name.localeCompare(b.name));
  }, [inv.data, filter, q]);
  // keep the open consume dialog pointed at the freshest copy
  const liveConsuming = consuming ? (inv.data?.find((i) => i.id === consuming.id) ?? consuming) : null;

  return (
    <>
      <PageHead eyebrow="The shared shelf" title="Shelf" description="Track shared essentials, quantities, and restock targets.">
        <Button data-testid="button-open-starter-pack" variant="outline" className="rounded-full" disabled={!hid || inv.isLoading || !!inv.error || members.isLoading} onClick={() => setStarterPackOpen(true)}><PackagePlus className="mr-1.5 h-4 w-4" />Set up your shelf</Button>
        <Button data-testid="button-open-sample-cart" variant="outline" className="rounded-full" disabled={!hid || inv.isLoading || !!inv.error || !inv.data} onClick={() => setSampleCartOpen(true)}><ShoppingBasket className="mr-1.5 h-4 w-4" />Sample cart</Button>
        <Button data-testid="button-add-item" className="rounded-full" onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="mr-1.5 h-4 w-4" />Add essential</Button>
      </PageHead>
      {hid && <div className="mb-8"><InventoryAgent householdId={hid} /></div>}
      {inv.isLoading ? <SkeletonRows n={4} /> : inv.error ? <ErrorPanel error={inv.error} onRetry={() => void inv.refetch()} />
        : inv.data && inv.data.length === 0 ? <EmptyStart hid={hid} onCustom={() => { setEditing(null); setFormOpen(true); }} onStarterPack={() => setStarterPackOpen(true)} starterDisabled={members.isLoading} />
        : (
          <>
            {inv.data?.length ? (
              consumption.isLoading
                ? <div className="mb-6 h-36 animate-pulse rounded-3xl bg-card" role="status" aria-label="Loading usage history" />
                : consumption.error
                  ? <p className="mb-6 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">Usage forecasts are unavailable right now. Shelf counts and restock targets are unchanged.</p>
                  : <div className="mb-6"><UpcomingNeeds inventory={inv.data} events={consumption.data ?? []} /></div>
            ) : null}
            <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center">
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {(['All', 'Needs attention', ...CATEGORIES] as Filter[]).map((f) => (
                  <button key={f} data-testid={`filter-${f}`} onClick={() => setFilter(f)} className={cn('whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm transition', filter === f ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-secondary')}>{f}</button>
                ))}
              </div>
              <div className="relative md:ml-auto md:w-60">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input data-testid="input-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an item" className="rounded-full bg-card pl-9" />
              </div>
            </div>
            {items.length === 0 ? <p className="py-12 text-center text-sm text-muted-foreground">Nothing matches that filter.</p> : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((i, idx) => (
                  <ItemCard key={i.id} item={i} index={idx} toggling={low.pendingId === i.id}
                    onEdit={() => { setEditing(i); setFormOpen(true); }} onConsume={() => setConsuming(i)} onDelete={() => setDeleting(i)} onToggleLow={() => low.toggle(i)}
                    onSearchOffers={() => setOfferItem(i)}
                    onCreateRestockDraft={() => createRestockDraft(i)}
                    restockDraftPending={restockDraft.isPending} />
                ))}
              </div>
            )}
          </>
        )}
      <ItemDialog hid={hid} open={formOpen} onOpenChange={setFormOpen} item={editing} />
      <ConsumeDialog hid={hid} item={liveConsuming} onClose={() => setConsuming(null)} />
      <DeleteDialog hid={hid} item={deleting} onClose={() => setDeleting(null)} />
      {offerItem && <ProductOffersDialog key={offerItem.id} householdId={hid} item={offerItem} onClose={() => setOfferItem(null)} />}
      {sampleCartOpen && session?.user.id && <SampleRetailerCart householdId={hid} userId={session.user.id} inventory={inv.data ?? []} onClose={() => setSampleCartOpen(false)} />}
      {hid && <StarterPackDialog key={hid} householdId={hid} inventory={inv.data ?? []} memberCount={members.data?.length ?? null}
        open={starterPackOpen} onOpenChange={setStarterPackOpen} onCreated={invalidate} />}
    </>
  );
}

function EmptyStart({ hid, onCustom, onStarterPack, starterDisabled }: { hid: string; onCustom: () => void; onStarterPack: () => void; starterDisabled: boolean }) {
  const create = useCreateItem();
  const creationKeys = useRef(new Map<string, string>());
  const invalidate = useInvalidateHousehold(hid);
  const { toast } = useToast();
  const [adding, setAdding] = useState<string | null>(null);
  return (
    <EmptyState title="An empty shelf" body="Homi never assumes what you have on hand. Start at zero, choose a starter pack, or add an item yourself.">
      <div className="flex w-full flex-col items-center gap-5">
        <div className="flex max-w-xl flex-wrap justify-center gap-2">
          {SUGGESTED.map((s) => (
            <button key={s.name} data-testid={`button-suggest-${s.name.replace(/\s/g, '-').toLowerCase()}`} disabled={!!adding}
              onClick={() => {
                setAdding(s.name);
                const action = JSON.stringify({ hid, ...s });
                if (!creationKeys.current.has(action)) creationKeys.current.set(action, crypto.randomUUID());
                create.mutate({ householdId: hid, data: { ...s, idempotencyKey: creationKeys.current.get(action)! } }, {
                  onSuccess: () => { creationKeys.current.delete(action); invalidate(); toast({ title: `${s.name} added`, description: 'Added to the shared household shelf.', variant: 'success' }); },
                  onError: (e) => toast({ title: 'Could not add', description: errMsg(e), variant: 'destructive' }),
                  onSettled: () => setAdding(null),
                });
              }}
              className="flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm transition hover:-translate-y-0.5 hover:border-accent disabled:opacity-50">
              <Plus className="h-3.5 w-3.5 text-accent" />{adding === s.name ? 'Adding...' : s.name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
        <Button data-testid="button-empty-starter-pack" className="rounded-full" disabled={starterDisabled} onClick={onStarterPack}><PackagePlus className="mr-1.5 h-4 w-4" />Set up with a starter pack</Button>
          <Button data-testid="button-add-custom" variant="outline" className="rounded-full" onClick={onCustom}>Add something else</Button>
        </div>
      </div>
    </EmptyState>
  );
}
