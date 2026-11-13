import { useListActivity, getListActivityQueryKey } from '@workspace/api-client-react';
import { useHousehold } from '@/lib/household';
import { usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, EmptyState, SkeletonRows } from '@/components/homi';
import { ActivityList } from '@/components/views';

export default function ActivityPage() {
  usePageMeta('Activity', 'A shared record of what was added, used and changed at home.');
  const { current } = useHousehold();
  const hid = current?.id ?? '';
  const act = useListActivity(hid, { query: { enabled: !!hid, queryKey: getListActivityQueryKey(hid), refetchInterval: 20000, refetchOnWindowFocus: true } });
  return (
    <div className="max-w-3xl">
      <PageHead eyebrow="Who did what" title="Activity" />
      {act.isLoading ? <SkeletonRows n={6} /> : act.error ? <ErrorPanel error={act.error} onRetry={() => void act.refetch()} />
        : !act.data?.length ? <EmptyState art="log" title="A quiet house" body="Every add, use and edit shows up here, so nobody has to keep score in their head." />
        : <ActivityList events={act.data} />}
    </div>
  );
}
