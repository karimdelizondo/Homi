import { useEffect, type ReactNode } from 'react';
import { Link, Redirect, useLocation } from 'wouter';
import { Activity, Boxes, Gauge, Home as HomeIcon, LogOut, ShoppingCart } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useHousehold } from '@/lib/household';
import { Logo, ErrorPanel } from '@/components/homi';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NotificationBell } from '@/components/notification-bell';

const NAV = [
  { href: '/dashboard', label: 'Overview', icon: Gauge },
  { href: '/inventory', label: 'Shelf', icon: Boxes },
  { href: '/activity', label: 'Activity', icon: Activity },
  { href: '/household', label: 'Household', icon: HomeIcon },
  { href: '/purchases', label: 'Purchases', icon: ShoppingCart },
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
  const name = (session?.user.user_metadata?.display_name as string | undefined) ?? session?.user.email ?? '';
  useEffect(() => {
    // Some browsers return a Promise here. It is not a React cleanup function.
    window.scrollTo(0, 0);
  }, [loc]);
  return (
    <div className="min-h-[100dvh] pb-24 md:pb-0">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 md:px-8">
          <Link href="/dashboard" data-testid="link-home"><Logo /></Link>
          <nav className="ml-6 hidden items-center gap-1 md:flex">
            {NAV.map((n) => {
              const active = loc === n.href;
              return (
                <Link key={n.href} href={n.href} data-testid={`link-nav-${n.label.toLowerCase()}`}
                  className={cn('relative rounded-full px-4 py-2 text-sm font-medium transition-colors', active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground')}>
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {households && households.length > 1 ? (
              <Select value={current?.id} onValueChange={select}>
                <SelectTrigger data-testid="select-household" className="h-9 w-[170px] rounded-full bg-card"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {households.map((h) => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <span data-testid="text-household-name" className="hidden max-w-[180px] truncate rounded-full bg-secondary px-3 py-1.5 text-sm font-medium sm:inline">{current?.name}</span>
            )}
            <NotificationBell householdId={current?.id ?? ''} />
            <span className="hidden max-w-[140px] truncate text-xs text-muted-foreground lg:inline">{name}</span>
            <Button data-testid="button-signout" variant="ghost" size="icon" onClick={() => void signOut()} title="Sign out"><LogOut className="h-4 w-4" /></Button>
          </div>
        </div>
      </header>
      <main key={current?.id} className="mx-auto max-w-6xl px-4 py-8 md:px-8 md:py-12">{children}</main>
      <nav className="fixed inset-x-3 bottom-3 z-40 grid grid-cols-5 rounded-2xl border border-border bg-card/95 p-1.5 shadow-lg backdrop-blur md:hidden">
        {NAV.map((n) => {
          const active = loc === n.href;
          return (
            <Link key={n.href} href={n.href} className={cn('flex flex-col items-center gap-0.5 rounded-xl py-2 text-[11px] font-medium transition', active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
              <n.icon className="h-4 w-4" />{n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
