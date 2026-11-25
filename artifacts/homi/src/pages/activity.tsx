import { useState } from 'react';
import { useListActivity, getListActivityQueryKey } from '@workspace/api-client-react';
import { useHousehold } from '@/lib/household';
import { usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { ActivityList } from '@/components/views';
import { activityFilterForType, filterActivityEvents, type ActivityFilter } from '@/lib/activity-filters';

const filters: { value: ActivityFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'restocked', label: 'Restocked' },
  { value: 'consumed', label: 'Consumed' },
  { value: 'adjusted', label: 'Adjusted' },
];

export default function ActivityPage() {
  usePageMeta('Activity', 'A shared record of what was added, used and changed at home.');
  const { current } = useHousehold();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const hid = current?.id ?? '';
  const act = useListActivity(hid, { query: { enabled: !!hid, queryKey: getListActivityQueryKey(hid), refetchInterval: 20000, refetchOnWindowFocus: true } });
  const visibleEvents = filterActivityEvents(act.data ?? [], filter);
  return (
    <div>
      <PageHead eyebrow="Who did what" title="Activity" description="A shared timeline of what was added, used, and adjusted." />
      {act.isLoading ? <SkeletonRows n={6} /> : act.error ? <ErrorPanel error={act.error} onRetry={() => void act.refetch()} />
        : !act.data?.length ? <EmptyState art="log" title="A quiet house" body="Every add, use and edit shows up here, so nobody has to keep score in their head." />
        : (
          <>
            <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-card-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter activity">
                {filters.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`activity-filter-${option.value}`}
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                    className={`min-h-10 rounded-full border px-4 text-sm font-medium transition-colors ${filter === option.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-secondary'}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="px-1 text-xs text-muted-foreground" aria-live="polite">
                {visibleEvents.length} {visibleEvents.length === 1 ? 'event' : 'events'}
                {filter !== 'all' && act.data.some((event) => activityFilterForType(event.eventType) === filter) ? ` · ${filters.find((entry) => entry.value === filter)?.label}` : ''}
              </p>
            </div>
            {visibleEvents.length
              ? <ActivityList events={visibleEvents} />
              : <EmptyState art="log" title="No matching activity" body="There are no events in this category yet. Choose All to see every household activity event." />}
          </>
        )}
    </div>
  );
}
