import { type ReactNode, useEffect, useState } from 'react';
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
import Dashboard from '@/pages/dashboard';
import Inventory from '@/pages/inventory';
import ActivityPage from '@/pages/activity';
import HouseholdPage from '@/pages/household';
import Demo from '@/pages/demo';
import Purchases from '@/pages/purchases';
import PurchasingAgent from '@/pages/purchasing-agent';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (n, e) => n < 1 && (e as { status?: number })?.status !== 401 && (e as { status?: number })?.status !== 403, refetchOnWindowFocus: true } },
});

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={AuthPage} />
        <Route path="/demo" component={Demo} />
        <Route path="/join" component={OnboardingEntry} />
        <Route path="/j/:inviteCode" component={OnboardingEntry} />
        <Route path="/onboarding" component={OnboardingEntry} />
        <Route path="/dashboard">{() => <RequireAuth><Dashboard /></RequireAuth>}</Route>
        <Route path="/inventory">{() => <RequireAuth><Inventory /></RequireAuth>}</Route>
        <Route path="/activity">{() => <RequireAuth><ActivityPage /></RequireAuth>}</Route>
        <Route path="/household">{() => <RequireAuth><HouseholdPage /></RequireAuth>}</Route>
        <Route path="/purchases">{() => <RequireAuth><Purchases /></RequireAuth>}</Route>
        <Route path="/purchasing-agent">{() => <RequireAuth><PurchasingAgent /></RequireAuth>}</Route>
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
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
