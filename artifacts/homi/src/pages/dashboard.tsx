import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { useGetSummary, getGetSummaryQueryKey, useListInventory, getListInventoryQueryKey, useListActivity, getListActivityQueryKey } from '@workspace/api-client-react';
import { useHousehold } from '@/lib/household';
import { usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { SummaryBoard, ActivityList } from '@/components/views';
import { Button } from '@/components/ui/button';
import { InventoryAgent } from '@/components/inventory-agent';

const POLL = { refetchInterval: 20000, refetchOnWindowFocus: true } as const;

export default function Dashboard() {
  usePageMeta('Overview', 'Stock health for your shared household at a glance.');
  const { current } = useHousehold();
  const hid = current?.id ?? '';
  const sum = useGetSummary(hid, { query: { enabled: !!hid, queryKey: getGetSummaryQueryKey(hid), ...POLL } });
  const inv = useListInventory(hid, { query: { enabled: !!hid, queryKey: getListInventoryQueryKey(hid), ...POLL } });
  const act = useListActivity(hid, { query: { enabled: !!hid, queryKey: getListActivityQueryKey(hid), ...POLL } });
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  return (
    <>
      <PageHead eyebrow={`${greet} at ${current?.name ?? 'home'}`} title="How's the shelf?">
        <Button asChild variant="outline" className="rounded-full"><Link href="/inventory" data-testid="link-to-inventory">Open shelf <ArrowRight className="ml-1.5 h-4 w-4" /></Link></Button>
      </PageHead>
      {hid && <div className="mb-8"><InventoryAgent householdId={hid} /></div>}
      {sum.isLoading ? <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]"><div className="h-72 animate-pulse rounded-3xl bg-muted" /><div className="h-72 animate-pulse rounded-3xl bg-muted/60" /></div>
        : sum.error ? <ErrorPanel error={sum.error} onRetry={() => void sum.refetch()} />
        : sum.data && (sum.data.totalItems === 0
          ? <EmptyState title="Nothing on the shelf yet" body="Add the things your household actually shares: toilet paper, dish soap, laundry pods. Start small."><Button asChild className="rounded-full"><Link href="/inventory" data-testid="link-add-first">Add your first essential</Link></Button></EmptyState>
          : <SummaryBoard s={sum.data} items={inv.data} />)}
      <section className="mt-12">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="font-display text-2xl font-semibold">Lately</h2>
          <Link href="/activity" className="text-sm text-accent hover:underline" data-testid="link-all-activity">All activity</Link>
        </div>
        {act.isLoading ? <SkeletonRows n={3} /> : act.error ? <ErrorPanel error={act.error} onRetry={() => void act.refetch()} />
          : !act.data?.length ? <p className="text-sm text-muted-foreground">No activity yet. It fills in as people add and use things.</p>
          : <ActivityList events={act.data.slice(0, 6)} />}
      </section>
      <p className="mt-12 rounded-2xl border border-dashed border-border px-4 py-3 text-xs text-muted-foreground">AI can explain stock patterns and suggest replenishment. Household proposals and exact CAD estimate splits are available under Purchases; recording a simulated purchase does not place an order, collect payment, or change inventory.</p>
    </>
  );
}
