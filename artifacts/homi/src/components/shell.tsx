import { useEffect, type ReactNode } from 'react';
import { Link, Redirect, useLocation } from 'wouter';
import { Activity, Boxes, Gauge, Home as HomeIcon, LogOut, ShoppingCart, Sparkles } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useHousehold } from '@/lib/household';
import { Logo, ErrorPanel } from '@/components/homi';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NotificationBell } from '@/components/notification-bell';
import { ProfileSettingsMenu } from '@/components/profile-settings-menu';
import { playSound, unlockAudio } from '@/lib/sound-effects';
import { getScrollPosition, saveScrollPosition, scrollPositionKey } from '@/lib/scroll-position';

const NAV = [
  { href: '/dashboard', label: 'Overview', icon: Gauge },
  { href: '/inventory', label: 'Shelf', icon: Boxes },
  { href: '/activity', label: 'Activity', icon: Activity },
  { href: '/household', label: 'Household', icon: HomeIcon },
  { href: '/purchases', label: 'Purchases', icon: ShoppingCart },
  { href: '/purchasing-agent', label: 'Agent', icon: Sparkles },
];

function FullSkeleton() {
  return (
    <div className="min-h-[100dvh] p-8">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="h-10 w-40 animate-pulse rounded-xl bg-muted" />
        <div className="h-32 animate-pulse rounded-3xl bg-muted/70" />
        <div className="h-64 animate-pulse rounded-3xl bg-muted/50" />
      </div>
    </div>
  );
}

export function RequireAuth({ children, needsHousehold = true }: { children: ReactNode; needsHousehold?: boolean }) {
  const { ready, session } = useAuth();
  const { households, isLoading, error, refetch } = useHousehold();
  if (!ready) return <FullSkeleton />;
  if (!session) return <Redirect to="/" />;
  if (!needsHousehold) return <>{children}</>;
  if (isLoading) return <FullSkeleton />;
  if (error)
    return (
      <div className="mx-auto max-w-2xl p-8 pt-24">
        <ErrorPanel error={error} onRetry={refetch} />
      </div>
    );
  if (households && households.length === 0) return <Redirect to="/onboarding" />;
  return <AppShell>{children}</AppShell>;
}

function AppShell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const { households, current, select } = useHousehold();
  const { signOut, session } = useAuth();
  const userId = session?.user.id ?? null;
  const name = (session?.user.user_metadata?.display_name as string | undefined) ?? session?.user.email ?? '';
  useEffect(() => {
    const unlockOnGesture = () => unlockAudio(userId);
    document.addEventListener('pointerdown', unlockOnGesture, { capture: true, passive: true });
    document.addEventListener('keydown', unlockOnGesture, true);
    return () => {
      document.removeEventListener('pointerdown', unlockOnGesture, true);
      document.removeEventListener('keydown', unlockOnGesture, true);
    };
  }, [userId]);
  useEffect(() => {
    const key = scrollPositionKey(userId, current?.id, loc);
    window.scrollTo(0, getScrollPosition(key));
    return () => saveScrollPosition(key, window.scrollY);
  }, [loc, current?.id, userId]);

  const navigate = (href: string) => {
    if (loc !== href) playSound('navigation', userId);
  };

  return (
    <div className="min-h-[100dvh] pb-24 md:pb-0">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[4.25rem] max-w-7xl items-center gap-1 px-3 sm:h-[4.5rem] sm:gap-3 sm:px-4 md:gap-5 md:px-8">
          <Link href="/dashboard" data-testid="link-home"><Logo /></Link>
          <nav aria-label="Main navigation" className="ml-3 hidden items-center gap-1 md:flex lg:ml-7">
            {NAV.map((n) => {
              const active = loc === n.href;
              return (
                <Link key={n.href} href={n.href} onClick={() => navigate(n.href)} data-testid={`link-nav-${n.label.toLowerCase()}`} aria-current={active ? 'page' : undefined}
                  className={cn('relative inline-flex min-h-10 items-center gap-2 rounded-full px-3 py-2 text-sm font-semibold transition-colors duration-200', active ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground')}>
                  <n.icon className="h-4 w-4" aria-hidden="true" />
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            {households && households.length > 1 ? (
              <Select value={current?.id} onValueChange={select}>
                <SelectTrigger data-testid="select-household" aria-label="Select household" title="Change household" className="h-10 w-[min(23vw,150px)] rounded-full border-border/80 bg-card text-[10px] font-medium sm:w-[170px] sm:text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {households.map((h) => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <span data-testid="text-household-name" className="hidden max-w-[180px] truncate rounded-full bg-secondary/75 px-3.5 py-2 text-xs font-semibold text-secondary-foreground sm:inline">{current?.name}</span>
            )}
            <NotificationBell householdId={current?.id ?? ''} />
            <span className="hidden max-w-[140px] truncate text-xs text-muted-foreground xl:inline">{name}</span>
            <ProfileSettingsMenu name={name} userId={session?.user.id ?? null} />
            <Button data-testid="button-signout" variant="ghost" size="icon" className="h-10 w-10 rounded-xl text-muted-foreground hover:text-primary" onClick={() => void signOut()} title="Sign out" aria-label="Sign out"><LogOut className="h-4 w-4" /></Button>
          </div>
        </div>
      </header>
      <main key={current?.id} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-7 sm:px-6 md:px-8 md:py-10">{children}</main>
      <nav aria-label="Mobile navigation" className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 grid grid-cols-6 rounded-[1.35rem] border border-border/80 bg-card/95 p-1.5 shadow-[0_12px_35px_-18px_hsl(var(--primary)/.45)] backdrop-blur-xl md:hidden">
        {NAV.map((n) => {
          const active = loc === n.href;
          return (
            <Link key={n.href} href={n.href} onClick={() => navigate(n.href)} data-testid={`mobile-nav-${n.label.toLowerCase()}`} aria-current={active ? 'page' : undefined} title={n.label} className={cn('flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-1.5 text-[10px] font-semibold leading-tight transition-colors sm:text-[11px]', active ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-secondary/60')}>
              <n.icon className="h-[18px] w-[18px]" aria-hidden="true" />{n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
