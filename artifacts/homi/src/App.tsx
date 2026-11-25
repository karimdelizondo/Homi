import { type ComponentType, type ReactNode, Suspense, lazy, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthProvider } from '@/lib/auth';
import { captureJoinToken } from '@/lib/util';
import { ThemeProvider } from '@/lib/theme';
import { HouseholdProvider } from '@/lib/household';
import { RequireAuth } from '@/components/shell';
import NotFound from '@/pages/not-found';
import AuthPage from '@/pages/auth';
import Onboarding from '@/pages/onboarding';
const Dashboard = lazy(() => import('@/pages/dashboard'));
const Inventory = lazy(() => import('@/pages/inventory'));
const ActivityPage = lazy(() => import('@/pages/activity'));
const HouseholdPage = lazy(() => import('@/pages/household'));
const Demo = lazy(() => import('@/pages/demo'));
const Purchases = lazy(() => import('@/pages/purchases'));
const PurchasingAgent = lazy(() => import('@/pages/purchasing-agent'));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (n, e) => n < 1 && (e as { status?: number })?.status !== 401 && (e as { status?: number })?.status !== 403, refetchOnWindowFocus: true } },
});

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={AuthPage} />
        <Route path="/demo">{() => <Suspense fallback={<RouteChunkSkeleton />}><Demo /></Suspense>}</Route>
        <Route path="/join" component={OnboardingEntry} />
        <Route path="/j/:inviteCode" component={OnboardingEntry} />
        <Route path="/onboarding" component={OnboardingEntry} />
        <Route path="/dashboard">{() => <AuthenticatedPage Page={Dashboard} />}</Route>
        <Route path="/inventory">{() => <AuthenticatedPage Page={Inventory} />}</Route>
        <Route path="/activity">{() => <AuthenticatedPage Page={ActivityPage} />}</Route>
        <Route path="/household">{() => <AuthenticatedPage Page={HouseholdPage} />}</Route>
        <Route path="/purchases">{() => <AuthenticatedPage Page={Purchases} />}</Route>
        <Route path="/purchasing-agent">{() => <AuthenticatedPage Page={PurchasingAgent} />}</Route>
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function AuthenticatedPage({ Page }: { Page: ComponentType }) {
  return (
    <RequireAuth>
      <Suspense fallback={<RouteChunkSkeleton />}>
        <Page />
      </Suspense>
    </RequireAuth>
  );
}

function RouteChunkSkeleton() {
  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-7 sm:px-6 md:px-8 md:py-10" role="status" aria-label="Loading page">
      <div className="h-9 w-48 animate-pulse rounded-xl bg-muted/75" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-24 animate-pulse rounded-2xl bg-card" />)}
      </div>
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="h-64 animate-pulse rounded-3xl bg-muted/60" />
        <div className="h-64 animate-pulse rounded-3xl bg-muted/40" />
      </div>
    </div>
  );
}

function OnboardingEntry() {
  const [captured, setCaptured] = useState(false);
  useEffect(() => {
    captureJoinToken();
    setCaptured(true);
  }, []);

  if (!captured) return null;
  return <RequireAuth needsHousehold={false}><Onboarding /></RequireAuth>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>
          <HouseholdProvider>
            <TooltipProvider>
              <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
                <Router />
              </WouterRouter>
              <Toaster />
            </TooltipProvider>
          </HouseholdProvider>
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
