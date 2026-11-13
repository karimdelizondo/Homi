import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Check, Copy, Lock, UserPlus } from 'lucide-react';
import { useListMembers, getListMembersQueryKey, useCreateInvite, type Invite } from '@workspace/api-client-react';
import { useHousehold } from '@/lib/household';
import { errMsg, usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, SkeletonRows } from '@/components/homi';
import { MemberList } from '@/components/views';
import { Button } from '@/components/ui/button';

export default function HouseholdPage() {
  usePageMeta('Household', 'Roommates, invites and settings for your Homi household.');
  const { current } = useHousehold();
  const hid = current?.id ?? '';
  const members = useListMembers(hid, { query: { enabled: !!hid, queryKey: getListMembersQueryKey(hid), refetchInterval: 20000, refetchOnWindowFocus: true } });
  const isAdmin = current?.role === 'admin';
  return (
    <>
      <PageHead eyebrow={current?.name ?? ''} title="Household">
        <Button asChild variant="outline" className="rounded-full"><Link href="/onboarding" data-testid="link-add-household">Join or start another</Link></Button>
      </PageHead>
      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <section className="rise rounded-3xl border border-card-border bg-card p-6">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-2xl font-semibold">Roommates</h2>
            <span className="font-mono text-xs text-muted-foreground">{members.data?.length ?? 0} of 5</span>
          </div>
          <div className="mt-3">
            {members.isLoading ? <SkeletonRows n={2} /> : members.error ? <ErrorPanel error={members.error} onRetry={() => void members.refetch()} /> : <MemberList members={members.data ?? []} />}
          </div>
        </section>
        <div className="space-y-5">
          {isAdmin ? <InviteCard hid={hid} /> : (
            <section className="rise rounded-3xl bg-secondary p-6">
              <Lock className="h-5 w-5 text-muted-foreground" />
              <h2 className="font-display mt-2 text-xl font-semibold">Invites</h2>
              <p className="mt-1 text-sm text-muted-foreground">Only the household admin can create invite codes. Ask them to send one.</p>
            </section>
          )}
          <section className="rise rounded-3xl border border-card-border bg-card p-6" style={{ animationDelay: '80ms' }}>
            <h2 className="font-display text-xl font-semibold">Settings</h2>
            <dl className="mt-4 space-y-3 text-sm">
              {[['Name', current?.name], ['Currency', current?.currency], ['Your role', current?.role], ['Created', current && new Date(current.createdAt).toLocaleDateString('en-CA', { dateStyle: 'medium' })], ['Live purchasing', 'Off in M1'], ['Smart suggestions', 'Not in M1']].map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-border pb-2 last:border-0"><dt className="text-muted-foreground">{k}</dt><dd data-testid={`text-setting-${String(k).replace(/\s/g, '-').toLowerCase()}`} className="font-medium">{v}</dd></div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Read-only defaults for now.</p>
          </section>
        </div>
      </div>
    </>
  );
}

function InviteCard({ hid }: { hid: string }) {
  const create = useCreateInvite();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const link = invite ? `${window.location.origin}${import.meta.env.BASE_URL}onboarding?token=${encodeURIComponent(invite.token)}` : '';
  const copy = async (what: 'code' | 'link') => {
    if (!invite) return;
    await navigator.clipboard.writeText(what === 'code' ? invite.token : link);
    setCopied(what);
  };
  return (
    <section className="rise chinook-sky rounded-3xl p-6 text-[hsl(40_50%_97%)]">
      <UserPlus className="h-5 w-5 opacity-80" />
      <h2 className="font-display mt-2 text-2xl font-semibold">Invite a roommate</h2>
      <p className="mt-1 text-sm opacity-80">Each code works once and expires in 24 hours.</p>
      {invite && (
        <div className="mt-4 rounded-2xl bg-black/20 p-3">
          <p data-testid="text-invite-token" className="break-all font-mono text-xs">{invite.token}</p>
          <p className="mt-2 text-xs opacity-70">Expires {new Date(invite.expiresAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          <div className="mt-3 flex gap-2">
            <Button data-testid="button-copy-code" size="sm" variant="secondary" className="rounded-full" onClick={() => void copy('code')}>{copied === 'code' ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}Code</Button>
            <Button data-testid="button-copy-link" size="sm" variant="secondary" className="rounded-full" onClick={() => void copy('link')}>{copied === 'link' ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}Link</Button>
          </div>
        </div>
      )}
      {create.error && <p className="mt-3 text-sm text-[hsl(18_90%_80%)]">{errMsg(create.error)}</p>}
      <Button data-testid="button-create-invite" className="mt-4 rounded-full bg-accent text-accent-foreground hover:bg-accent/90" disabled={create.isPending}
        onClick={() => create.mutate({ householdId: hid }, { onSuccess: setInvite })}>
        {create.isPending ? 'Creating...' : invite ? 'New code' : 'Create invite code'}
      </Button>
    </section>
  );
}
