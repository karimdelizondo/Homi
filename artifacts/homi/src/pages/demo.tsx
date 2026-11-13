import { Link } from 'wouter';
import { ArrowLeft, Eye } from 'lucide-react';
import { useGetDemo, getGetDemoQueryKey } from '@workspace/api-client-react';
import { usePageMeta } from '@/lib/util';
import { Logo, ErrorPanel, SkeletonRows } from '@/components/homi';
import { SummaryBoard, ActivityList, MemberList } from '@/components/views';
import { ItemCard } from '@/components/items';

export default function Demo() {
  usePageMeta('Sample home (read-only)', 'A fictional, read-only sample household showing how Homi tracks shared essentials.');
  const demo = useGetDemo({ query: { queryKey: getGetDemoQueryKey() } });
  const d = demo.data;
  return (
    <div className="min-h-[100dvh]">
      <div data-testid="banner-demo" className="sticky top-0 z-40 bg-accent text-accent-foreground">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5 text-sm md:px-8">
          <Eye className="h-4 w-4 shrink-0" />
          <span><b>Sample home.</b> Fictional people and items. Read-only, nothing saves, and you are not signed in.</span>
          <Link href="/" data-testid="link-back-login" className="ml-auto flex shrink-0 items-center gap-1 font-medium underline-offset-4 hover:underline"><ArrowLeft className="h-3.5 w-3.5" />Sign in</Link>
        </div>
      </div>
      <main className="mx-auto max-w-6xl px-4 py-10 md:px-8">
        <Logo />
        {demo.isLoading ? <div className="mt-8"><SkeletonRows n={4} /></div> : demo.error ? <div className="mt-8"><ErrorPanel error={demo.error} onRetry={() => void demo.refetch()} /></div> : d && (
          <>
            <p className="rise mt-10 font-mono text-xs uppercase tracking-[0.2em] text-accent">Demo household</p>
            <h1 className="rise font-display mt-1 text-5xl font-semibold">{d.household.name}</h1>
            <div className="mt-8"><SummaryBoard s={d.summary} items={d.inventory} /></div>
            <h2 className="font-display mb-4 mt-12 text-2xl font-semibold">The shelf</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {d.inventory.map((i, idx) => <ItemCard key={i.id} item={i} index={idx} readOnly />)}
            </div>
            <div className="mt-12 grid gap-8 lg:grid-cols-[1.4fr_1fr]">
              <section><h2 className="font-display mb-4 text-2xl font-semibold">Activity</h2>{d.activity.length ? <ActivityList events={d.activity} /> : <p className="text-sm text-muted-foreground">No activity in the sample.</p>}</section>
              <section className="rounded-3xl border border-card-border bg-card p-6"><h2 className="font-display text-2xl font-semibold">Roommates</h2><MemberList members={d.members} /></section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
