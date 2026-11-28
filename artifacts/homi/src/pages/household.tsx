import { useEffect, useState, type MouseEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Copy, Lock, Trash2, UserPlus } from 'lucide-react';
import {
  useListMembers, getListMembersQueryKey, getGetSummaryQueryKey, useCreateInvite, useRevokeHouseholdInvites,
  useDeleteHousehold, useRemoveHouseholdMember, type Household, type Invite, type Member,
} from '@workspace/api-client-react';
import { useHousehold } from '@/lib/household';
import { afterHouseholdDeletion } from '@/lib/household-state';
import { householdMembershipQueryKey } from '@/lib/household-selection-state';
import { useAuth } from '@/lib/auth';
import { canRemoveHouseholdMember } from '@/lib/household-member-removal';
import { errMsg, formatInviteCode, usePageMeta } from '@/lib/util';
import { PageHead, ErrorPanel, SkeletonRows } from '@/components/homi';
import { MemberAvatarGroup, MemberList } from '@/components/views';
import { HouseholdPhoto } from '@/components/photo-surfaces';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

export default function HouseholdPage() {
  usePageMeta('Household', 'Roommates, invites and settings for your Homi household.');
  const { current, households } = useHousehold();
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const hid = current?.id ?? '';
  const isAdmin = current?.role === 'admin';
  const removeMember = useRemoveHouseholdMember();
  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null);
  const members = useListMembers(hid, { query: { enabled: !!hid, queryKey: getListMembersQueryKey(hid), refetchInterval: 20000, refetchOnWindowFocus: true } });

  const closeMemberRemoval = (open: boolean) => {
    if (removeMember.isPending) return;
    if (!open) {
      setMemberToRemove(null);
      removeMember.reset();
    }
  };
  const confirmMemberRemoval = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!memberToRemove || removeMember.isPending) return;
    const removedMember = memberToRemove;
    removeMember.mutate({ householdId: hid, memberUserId: removedMember.userId }, {
      onSuccess: async () => {
        setMemberToRemove(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListMembersQueryKey(hid) }),
          queryClient.invalidateQueries({ queryKey: getGetSummaryQueryKey(hid) }),
        ]);
        toast({
          title: 'Roommate removed',
          description: `${removedMember.displayName} no longer has access to ${current?.name ?? 'this household'}. Shared history was kept.`,
          variant: 'success',
        });
      },
    });
  };

  return (
    <>
      <PageHead eyebrow={current?.name ?? ''} title="Household" description="Roommates, invitations, and shared household settings.">
        <Button asChild variant="outline" className="rounded-full"><Link href="/onboarding" data-testid="link-add-household">Join or start another</Link></Button>
      </PageHead>
      {current && <div className="mb-6"><HouseholdPhoto household={current} prominent /></div>}
      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <section className="homi-surface rise rounded-3xl border border-card-border bg-card p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <MemberAvatarGroup members={members.data ?? []} />
              <h2 className="font-display text-2xl font-semibold">Roommates</h2>
            </div>
            <span className="font-mono text-xs text-muted-foreground">{members.data?.length ?? 0} of 5</span>
          </div>
          <div className="mt-3">
            {members.isLoading ? <SkeletonRows n={2} /> : members.error ? <ErrorPanel error={members.error} onRetry={() => void members.refetch()} /> : (
              <MemberList
                members={members.data ?? []}
                canRemoveMember={(member) => canRemoveHouseholdMember(member, isAdmin, session?.user.id)}
                onRemoveMember={(member) => {
                  removeMember.reset();
                  setMemberToRemove(member);
                }}
                removalPending={removeMember.isPending}
              />
            )}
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
          <section className="homi-surface rise rounded-3xl border border-card-border bg-card p-6 shadow-sm" style={{ animationDelay: '80ms' }}>
            <h2 className="font-display text-xl font-semibold">Settings</h2>
            <dl className="mt-4 space-y-3 text-sm">
              {[['Name', current?.name], ['Currency', current?.currency], ['Your role', current?.role], ['Created', current && new Date(current.createdAt).toLocaleDateString('en-CA', { dateStyle: 'medium' })], ['Live purchasing', 'Off in M1'], ['Smart suggestions', 'Not in M1']].map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-border pb-2 last:border-0"><dt className="text-muted-foreground">{k}</dt><dd data-testid={`text-setting-${String(k).replace(/\s/g, '-').toLowerCase()}`} className="font-medium">{v}</dd></div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Read-only defaults for now.</p>
            {current?.canDelete && current && (
              <DeleteHousehold household={current} households={households} />
            )}
          </section>
        </div>
      </div>
      <AlertDialog open={!!memberToRemove} onOpenChange={closeMemberRemoval}>
        <AlertDialogContent data-testid="dialog-remove-household-member" className="rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-2xl">
              Remove {memberToRemove?.displayName} from {current?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They will lose access to this household, but their Homi account and profile will remain.
              Shared purchase, expense, inventory, and activity history will be kept for the remaining members.
              If they have an unpaid share for an approved purchase, removal will be blocked until it is paid.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeMember.error && (
            <p role="alert" data-testid="status-remove-household-member-error" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
              {errMsg(removeMember.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-remove-household-member" disabled={removeMember.isPending}>
              Keep roommate
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="button-confirm-remove-household-member"
              onClick={confirmMemberRemoval}
              disabled={!memberToRemove || removeMember.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {removeMember.isPending ? 'Removing…' : 'Remove roommate'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DeleteHousehold({ household, households }: { household: Household; households: Household[] | undefined }) {
  const deletion = useDeleteHousehold();
  const queryClient = useQueryClient();
  const { select, clearSelection } = useHousehold();
  const { session } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const matchesHouseholdName = confirmation.trim() === household.name;

  const closeDialog = (nextOpen: boolean) => {
    if (deletion.isPending) return;
    setOpen(nextOpen);
    if (!nextOpen) {
      setConfirmation('');
      deletion.reset();
    }
  };

  const confirmDeletion = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!matchesHouseholdName || deletion.isPending) return;
    deletion.mutate({ householdId: household.id }, {
      onSuccess: async () => {
        const listKey = householdMembershipQueryKey(session?.user.id);
        const cached = queryClient.getQueryData<Household[]>(listKey) ?? households;
        const immediate = afterHouseholdDeletion(cached, household.id, household.id);
        queryClient.setQueryData(listKey, immediate.households);
        if (immediate.selectedHouseholdId) select(immediate.selectedHouseholdId);
        else clearSelection();

        queryClient.removeQueries({
          predicate: (query) => query.queryKey.includes(household.id),
        });
        await queryClient.invalidateQueries({ queryKey: listKey });

        const refreshed = queryClient.getQueryData<Household[]>(listKey) ?? immediate.households;
        const finalState = afterHouseholdDeletion(refreshed, household.id, household.id);
        queryClient.setQueryData(listKey, finalState.households);
        if (finalState.selectedHouseholdId) {
          select(finalState.selectedHouseholdId);
          setLocation('/dashboard');
        } else {
          clearSelection();
          setLocation('/onboarding');
        }

        setOpen(false);
        setConfirmation('');
        toast({
          title: `${household.name} deleted`,
          description: finalState.households.length
            ? 'Your other household is ready.'
            : 'Your account is still active. You can join or create a household.',
          variant: 'success',
        });
      },
    });
  };

  return (
    <div className="mt-6 border-t border-border pt-5">
      <h3 className="font-display text-lg font-semibold">Delete household</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Permanently remove this household and its shared data. Roommate accounts and profiles will remain.
      </p>
      <AlertDialog open={open} onOpenChange={closeDialog}>
        <AlertDialogTrigger asChild>
          <Button
            data-testid="button-delete-household"
            variant="destructive"
            className="mt-4 rounded-full"
            onClick={() => deletion.reset()}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Delete {household.name}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent data-testid="dialog-delete-household" className="max-h-[90vh] overflow-y-auto rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-2xl">Delete {household.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the household, its memberships, invitations, inventory, activity history,
              notifications, purchase proposals, expense allocations, and simulated purchase history.
              This cannot be undone. User accounts and profiles will not be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <label htmlFor="confirm-household-name" className="text-sm font-medium">
              Type <span className="font-semibold text-foreground">{household.name}</span> to confirm.
            </label>
            <Input
              id="confirm-household-name"
              data-testid="input-confirm-household-name"
              autoComplete="off"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              disabled={deletion.isPending}
              placeholder={household.name}
            />
          </div>
          {deletion.error && (
            <p data-testid="status-delete-household-error" role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
              {errMsg(deletion.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-household" disabled={deletion.isPending}>
              Keep household
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="button-confirm-delete-household"
              onClick={confirmDeletion}
              disabled={!matchesHouseholdName || deletion.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletion.isPending ? (
                'Deleting...'
              ) : (
                <><AlertTriangle className="mr-2 h-4 w-4" />Delete household</>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function InviteCard({ hid }: { hid: string }) {
  const create = useCreateInvite();
  const revoke = useRevokeHouseholdInvites();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const link = invite ? `${window.location.origin}${import.meta.env.BASE_URL}j/${encodeURIComponent(invite.token)}` : '';
  const copy = async (what: 'code' | 'link') => {
    if (!invite) return;
    await navigator.clipboard.writeText(what === 'code' ? formatInviteCode(invite.token) : link);
    setCopied(what);
  };
  return (
    <section className="homi-surface rise chinook-sky rounded-3xl p-6 text-primary-foreground shadow-sm">
      <UserPlus className="h-5 w-5 opacity-80" />
      <h2 className="font-display mt-2 text-2xl font-semibold">Invite a roommate</h2>
       <p className="mt-1 text-sm opacity-80">Share this short link with up to four roommates. It works for 24 hours or until an admin revokes it.</p>
      {invite && (
        <div className="mt-4 rounded-2xl bg-black/20 p-3">
          <p data-testid="text-invite-token" className="font-mono text-sm tracking-wider">{formatInviteCode(invite.token)}</p>
          <p className="mt-1 text-xs opacity-70">Code is case-sensitive. Sharing the link is easiest.</p>
          <p className="mt-2 text-xs opacity-70">Expires {new Date(invite.expiresAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          <div className="mt-3 flex gap-2">
            <Button data-testid="button-copy-code" size="sm" variant="secondary" className="rounded-full" onClick={() => void copy('code')}>{copied === 'code' ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}Code</Button>
            <Button data-testid="button-copy-link" size="sm" variant="secondary" className="rounded-full" onClick={() => void copy('link')}>{copied === 'link' ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}Link</Button>
          </div>
        </div>
      )}
      {create.error && <p className="mt-3 text-sm text-[hsl(18_90%_80%)]">{errMsg(create.error)}</p>}
      {revoke.error && <p role="alert" className="mt-3 text-sm text-[hsl(18_90%_80%)]">{errMsg(revoke.error)}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
      <Button data-testid="button-create-invite" className="rounded-full bg-accent text-accent-foreground hover:bg-accent/90" disabled={create.isPending}
        onClick={() => create.mutate({ householdId: hid }, { onSuccess: setInvite })}>
        {create.isPending ? 'Creating...' : invite ? 'Create another link' : 'Create invite link'}
      </Button>
      <Button
        data-testid="button-revoke-invites"
        type="button"
        variant="secondary"
        className="rounded-full"
        disabled={revoke.isPending}
        onClick={() => setRevokeOpen(true)}
      >
        {revoke.isPending ? 'Revoking…' : 'Revoke active links'}
      </Button>
      </div>
      <AlertDialog open={revokeOpen} onOpenChange={(open) => !revoke.isPending && setRevokeOpen(open)}>
        <AlertDialogContent className="rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-xl">Revoke active invite links?</AlertDialogTitle>
            <AlertDialogDescription>
              Roommates will no longer be able to join with any active invitation links for this household. You can create a new link afterward. Current members and household data will not be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoke.isPending}>Keep links</AlertDialogCancel>
            <AlertDialogAction
              data-testid="button-confirm-revoke-invites"
              disabled={revoke.isPending}
              onClick={(event) => {
                event.preventDefault();
                revoke.mutate({ householdId: hid }, {
                  onSuccess: () => {
                    setInvite(null);
                    setCopied(null);
                    setRevokeOpen(false);
                    revoke.reset();
                  },
                });
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {revoke.isPending ? 'Revoking…' : 'Revoke links'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
