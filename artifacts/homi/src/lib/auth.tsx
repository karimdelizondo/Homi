import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { setAuthTokenGetter, useGetConfig, getGetConfigQueryKey, getGetDemoQueryKey, type AppConfig } from '@workspace/api-client-react';
import { drainPhotoCleanup } from '@/lib/photo-storage';

type AuthCtx = {
  config: AppConfig | undefined;
  configLoading: boolean;
  configError: unknown;
  retryConfig: () => void;
  client: SupabaseClient | null;
  session: Session | null;
  ready: boolean;
  recovery: boolean;
  clearRecovery: () => void;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);
const PUBLIC_KEYS: string[] = [getGetConfigQueryKey()[0], getGetDemoQueryKey()[0]];

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const cfg = useGetConfig({ query: { queryKey: getGetConfigQueryKey(), staleTime: Infinity, retry: 1 } });
  const config = cfg.data;
  const client = useMemo(() => {
    if (!config?.configured || !config.supabaseUrl || !config.supabasePublishableKey) return null;
    return createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }, [config?.configured, config?.supabaseUrl, config?.supabasePublishableKey]);

  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const lastUser = useRef<string | null | undefined>(undefined);

  const clearPrivate = () => {
    qc.removeQueries({ predicate: (q) => !PUBLIC_KEYS.includes(String(q.queryKey[0])) });
  };
  const clearRef = useRef(clearPrivate);
  clearRef.current = clearPrivate;

  useEffect(() => {
    let active = true;
    let authEventReceived = false;
    if (!client) {
      setAuthTokenGetter(null);
      if (config && !config.configured) setReady(true);
      return;
    }
    setAuthTokenGetter(async () => (await client.auth.getSession()).data.session?.access_token ?? null);
    const apply = (s: Session | null) => {
      if (!active) return;
      const uid = s?.user.id ?? null;
      if (lastUser.current !== undefined && lastUser.current !== uid) clearRef.current();
      lastUser.current = uid;
      setSession(s);
      setReady(true);
    };
    void client.auth.getSession().then(({ data }) => {
      // A later sign-in/sign-out event must win over the initial async read.
      if (!authEventReceived) apply(data.session);
    });
    const { data: sub } = client.auth.onAuthStateChange((event, s) => {
      if (!active) return;
      authEventReceived = true;
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      apply(s);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
      setAuthTokenGetter(null);
    };
  }, [client, config]);

  useEffect(() => {
    if (!client || !session?.user.id) return;
    let active = true;
    const retryPendingPhotoCleanup = () => {
      if (active) void drainPhotoCleanup(client).catch(() => undefined);
    };
    retryPendingPhotoCleanup();
    window.addEventListener('focus', retryPendingPhotoCleanup);
    return () => {
      active = false;
      window.removeEventListener('focus', retryPendingPhotoCleanup);
    };
  }, [client, session?.user.id]);

  const value: AuthCtx = {
    config,
    configLoading: cfg.isLoading,
    configError: cfg.error,
    retryConfig: () => void cfg.refetch(),
    client,
    session,
    ready: ready || !!cfg.error,
    recovery,
    clearRecovery: () => setRecovery(false),
    signOut: async () => {
      clearRef.current();
      localStorage.removeItem('homi.household');
      if (client) await client.auth.signOut();
      setSession(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
