import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { useGetSummary, getGetSummaryQueryKey, useListInventory, getListInventoryQueryKey, useListActivity, getListActivityQueryKey, useListPurchases, getListPurchasesQueryKey } from '@workspace/api-client-react';
import { useHousehold } from '@/lib/household';
import { usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { SummaryBoard, SummaryMetrics, ActivityList } from '@/components/views';
import { Button } from '@/components/ui/button';
import { InventoryAgent } from '@/components/inventory-agent';
import { HouseholdPhoto } from '@/components/photo-surfaces';
import { MonthlyBudgetCard } from '@/components/monthly-budget-card';

const POLL = { refetchInterval: 20000, refetchOnWindowFocus: true } as const;

export default function Dashboard() {
  usePageMeta('Overview', 'Stock health for your shared household at a glance.');
  const { current } = useHousehold();
  const hid = current?.id ?? '';
  const sum = useGetSummary(hid, { query: { enabled: !!hid, queryKey: getGetSummaryQueryKey(hid), ...POLL } });
  const inv = useListInventory(hid, { query: { enabled: !!hid, queryKey: getListInventoryQueryKey(hid), ...POLL } });
  const act = useListActivity(hid, { query: { enabled: !!hid, queryKey: getListActivityQueryKey(hid), ...POLL } });
  const purchases = useListPurchases(hid, {
    query: {
      enabled: !!hid,
      queryKey: getListPurchasesQueryKey(hid),
      ...POLL,
    },
  });
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  return (
    <>
      <PageHead eyebrow={`${greet} at ${current?.name ?? 'home'}`} title="How’s the shelf?" description="A calm, shared view of what’s stocked and what needs attention.">
        <Button asChild variant="outline" className="h-10 rounded-full border-primary/20 bg-card px-5 text-primary hover:bg-secondary hover:text-secondary-foreground"><Link href="/inventory" data-testid="link-to-inventory">Open shelf <ArrowRight className="ml-1.5 h-4 w-4" /></Link></Button>
      </PageHead>
      {current && <div className="mb-6 max-w-xl"><HouseholdPhoto household={current} /></div>}
      {hid && (
        <div className="mb-7">
          {purchases.isLoading ? (
            <div
              className="homi-surface rounded-3xl border border-card-border bg-card/75 p-5 shadow-sm sm:p-6"
              role="status"
              aria-label="Loading monthly household budget"
            >
              <div className="h-4 w-36 animate-pulse rounded bg-muted" />
              <div className="mt-3 h-7 w-52 max-w-full animate-pulse rounded bg-muted/80" />
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {Array.from({ length: 3 }, (_, index) => (
                  <div key={index} className="h-16 animate-pulse rounded-2xl bg-secondary/60" />
                ))}
              </div>
            </div>
          ) : purchases.error ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card/75 px-4 py-3">
              <p className="text-sm text-muted-foreground">Monthly budget couldn’t load.</p>
              <Button
                type="button"
                variant="outline"
                className="min-h-10 rounded-full"
                onClick={() => void purchases.refetch()}
              >
                Retry
              </Button>
            </div>
          ) : purchases.data ? (
            <MonthlyBudgetCard
              householdId={hid}
              budget={purchases.data.monthlyBudget}
              isAdmin={current?.role === 'admin'}
            />
          ) : null}
        </div>
      )}
      {sum.isLoading ? <div className="space-y-5" role="status" aria-label="Loading household overview">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-24 animate-pulse rounded-2xl bg-card" />)}
        </div>
        <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]"><div className="h-72 animate-pulse rounded-3xl bg-muted" /><div className="h-72 animate-pulse rounded-3xl bg-muted/60" /></div>
      </div>
        : sum.error ? <ErrorPanel error={sum.error} onRetry={() => void sum.refetch()} />
        : sum.data && (sum.data.totalItems === 0
          ? <div className="space-y-5"><SummaryMetrics s={sum.data} /><EmptyState title="Nothing on the shelf yet" body="Add the things your household actually shares: toilet paper, dish soap, laundry pods. Start small."><Button asChild className="rounded-full"><Link href="/inventory" data-testid="link-add-first">Add your first essential</Link></Button></EmptyState></div>
          : <SummaryBoard s={sum.data} items={inv.data} />)}
      {hid && <div className="mt-8"><InventoryAgent householdId={hid} /></div>}
      <section className="mt-12">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">A little household rhythm</p>
            <h2 className="font-display mt-1 text-2xl font-semibold md:text-3xl">Lately</h2>
          </div>
          <Link href="/activity" className="shrink-0 text-sm font-semibold text-primary underline decoration-primary/30 underline-offset-4 transition hover:decoration-primary" data-testid="link-all-activity">All activity</Link>
        </div>
        <div className="rounded-[1.75rem] border border-card-border bg-card/75 p-3 sm:p-5">
          {act.isLoading ? <SkeletonRows n={3} /> : act.error ? <ErrorPanel error={act.error} onRetry={() => void act.refetch()} />
            : !act.data?.length ? <p className="px-3 py-5 text-sm text-muted-foreground">No activity yet. It fills in as people add and use things.</p>
            : <ActivityList events={act.data.slice(0, 6)} />}
        </div>
      </section>
      <p className="mt-10 rounded-2xl border border-dashed border-border bg-secondary/35 px-4 py-3 text-xs leading-relaxed text-muted-foreground">AI can explain stock patterns and suggest replenishment. Household proposals and exact CAD estimate splits are available under Purchases; recording a simulated purchase updates stock using its saved package quantity, but does not place an order or collect payment.</p>
    </>
  );
}
