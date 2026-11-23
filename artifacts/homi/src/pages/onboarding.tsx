import { useState } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useCreateHousehold, useJoinHousehold, getListHouseholdsQueryKey, type Household } from '@workspace/api-client-react';
import { useAuth } from '@/lib/auth';
import { useHousehold } from '@/lib/household';
import { householdMembershipQueryKey } from '@/lib/household-selection-state';
import { JOIN_KEY, captureJoinToken, errMsg, formatInviteCode, isValidInviteCode, normalizeInviteCode, isSetupError, usePageMeta } from '@/lib/util';
import { Logo, ErrorPanel } from '@/components/homi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function Onboarding() {
  usePageMeta('Set up your home', 'Create a shared Homi household or join your roommates with an invite.');
  const [, nav] = useLocation();
  const qc = useQueryClient();
  const { signOut, session } = useAuth();
  const { select, households } = useHousehold();
  const [name, setName] = useState('');
  const [token, setToken] = useState(() => formatInviteCode(captureJoinToken()));
  const create = useCreateHousehold();
  const join = useJoinHousehold();
  const display = (session?.user.user_metadata?.display_name as string | undefined) ?? 'there';

  const done = (h: Household) => {
    sessionStorage.removeItem(JOIN_KEY);
    qc.setQueryData(householdMembershipQueryKey(session?.user.id), (old: Household[] | undefined) => [...(old ?? []).filter((x) => x.id !== h.id), h]);
    void qc.invalidateQueries({ queryKey: getListHouseholdsQueryKey() });
    select(h.id);
    nav('/dashboard');
  };
  const err = create.error ?? join.error;

  return (
    <div className="min-h-[100dvh]">
      <header className="mx-auto flex max-w-5xl items-center justify-between p-6">
        <Logo />
        <div className="flex gap-2">
          {households && households.length > 0 && <Button variant="ghost" onClick={() => nav('/dashboard')}>Back to my home</Button>}
          <Button data-testid="button-signout" variant="ghost" size="sm" onClick={() => void signOut()}><LogOut className="mr-1.5 h-4 w-4" />Sign out</Button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 pb-16 pt-6">
        <p className="rise font-mono text-xs uppercase tracking-[0.2em] text-accent">Hi {display}</p>
        <h1 className="rise font-display mt-2 max-w-2xl text-5xl font-semibold leading-tight md:text-6xl">Where do you live?</h1>
        <p className="rise mt-3 max-w-lg text-muted-foreground">Start a fresh shelf for your place, or step into one a roommate already set up.</p>
        {err && isSetupError(err) && <div className="mt-8"><ErrorPanel error={err} /></div>}
        <div className="mt-10 grid gap-5 md:grid-cols-[1.2fr_1fr]">
          <form className="rise rounded-3xl border border-card-border bg-card p-7" onSubmit={(e) => { e.preventDefault(); create.mutate({ data: { name: name.trim() } }, { onSuccess: done }); }}>
            <span className="font-mono text-xs text-muted-foreground">01 / start</span>
            <h2 className="font-display mt-2 text-3xl font-semibold">Start a household</h2>
            <p className="mt-1 text-sm text-muted-foreground">You become the admin. The shelf starts empty, no filler.</p>
            <Label className="mt-6 block">Household name</Label>
            <Input data-testid="input-household-name" className="mt-1.5 h-12 text-lg" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="The Kensington Flat" />
            <p className="mt-1.5 text-xs text-muted-foreground">Prices and future budgets in CAD.</p>
            {create.error && !isSetupError(create.error) && <p className="mt-3 text-sm text-destructive">{errMsg(create.error)}</p>}
            <Button data-testid="button-create-household" type="submit" className="mt-6 h-11 rounded-full px-6" disabled={name.trim().length < 2 || create.isPending}>{create.isPending ? 'Creating...' : 'Create household'}</Button>
          </form>
          <form className="rise rounded-3xl bg-primary p-7 text-primary-foreground" style={{ animationDelay: '80ms' }} onSubmit={(e) => { e.preventDefault(); join.mutate({ data: { token: normalizeInviteCode(token) } }, { onSuccess: done }); }}>
            <span className="font-mono text-xs opacity-60">02 / join</span>
            <h2 className="font-display mt-2 text-3xl font-semibold">Join with an invite</h2>
            <p className="mt-1 text-sm opacity-75">Paste the short code or open your roommate’s link. Each invite works for multiple roommates for 24 hours. Households can have up to five members.</p>
            <Input data-testid="input-invite-token" className="mt-6 h-12 border-white/20 bg-white/10 font-mono text-sm tracking-wider text-primary-foreground placeholder:text-primary-foreground/40" value={token} onChange={(e) => setToken(e.target.value)} placeholder="aB12-Cd34-Ef56-Gh78" />
            {join.error && !isSetupError(join.error) && <p className="mt-3 text-sm text-[hsl(18_90%_75%)]">{errMsg(join.error)}</p>}
            <Button data-testid="button-join-household" type="submit" className="mt-6 h-11 rounded-full bg-accent px-6 text-accent-foreground hover:bg-accent/90" disabled={!isValidInviteCode(token) || join.isPending}>{join.isPending ? 'Joining...' : 'Join household'}</Button>
          </form>
        </div>
      </main>
    </div>
  );
}
