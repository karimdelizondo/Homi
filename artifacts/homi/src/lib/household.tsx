import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useListHouseholds, type Household } from '@workspace/api-client-react';
import { useAuth } from './auth';
import {
  householdMembershipQueryKey,
  persistHouseholdSelection,
  readHouseholdSelectionCandidate,
  resolveHouseholdSelection,
  type HouseholdSelectionCandidate,
} from './household-selection-state';

type Ctx = {
  households: Household[] | undefined;
  isLoading: boolean;
  error: unknown;
  refetch: () => void;
  current: Household | undefined;
  select: (id: string) => void;
  clearSelection: () => void;
};
const HCtx = createContext<Ctx | null>(null);

export function HouseholdProvider({ children }: { children: ReactNode }) {
  const { session, ready } = useAuth();
  const userId = session?.user.id ?? null;
  const q = useListHouseholds({
    query: {
      enabled: ready && !!userId,
      queryKey: householdMembershipQueryKey(userId),
      refetchInterval: 20000,
      refetchOnWindowFocus: true,
      retry: 1,
    },
  });
  const [selection, setSelection] = useState<{
    userId: string | null;
    candidate: HouseholdSelectionCandidate;
    initialized: boolean;
  }>({
    userId: null,
    candidate: { householdId: null, source: 'none' },
    initialized: false,
  });
  const selectionReady = ready && selection.initialized && selection.userId === userId;
  const list = session && selectionReady ? q.data : undefined;

  // Wait for auth bootstrap before touching persisted household selection.
  useEffect(() => {
    if (!ready) return;
    if (!userId) {
      setSelection({
        userId: null,
        candidate: { householdId: null, source: 'none' },
        initialized: true,
      });
      return;
    }
    setSelection({
      userId,
      candidate: readHouseholdSelectionCandidate(userId, localStorage),
      initialized: true,
    });
  }, [ready, userId]);

  // Validate saved choices against this user's loaded memberships before
  // persisting either the choice or a safe fallback.
  useEffect(() => {
    if (!userId || !selectionReady || !q.isSuccess || !q.data) return;
    const ids = q.data.map((household) => household.id);
    const resolved = resolveHouseholdSelection(selection.candidate, ids);
    const hasLegacy = localStorage.getItem('homi.household') !== null;
    if (resolved === selection.candidate.householdId
      && selection.candidate.source === 'user'
      && !hasLegacy) return;
    persistHouseholdSelection(userId, resolved, localStorage);
    setSelection({
      userId,
      candidate: {
        householdId: resolved,
        source: resolved ? 'user' : 'none',
      },
      initialized: true,
    });
  }, [userId, selectionReady, q.isSuccess, q.data, selection.candidate]);

  const current = list?.find((household) => household.id === selection.candidate.householdId)
    ?? (q.isSuccess ? list?.[0] : undefined);
  const select = useCallback((id: string) => {
    if (!userId || !selectionReady) return;
    const belongsToUser = q.data?.some((household) => household.id === id) ?? false;
    const candidate: HouseholdSelectionCandidate = {
      householdId: id,
      source: belongsToUser ? 'user' : 'pending',
    };
    if (belongsToUser) persistHouseholdSelection(userId, id, localStorage);
    setSelection({ userId, candidate, initialized: true });
  }, [userId, selectionReady, q.data]);
  const clearSelection = useCallback(() => {
    if (!userId || !selectionReady) return;
    persistHouseholdSelection(userId, null, localStorage);
    setSelection({
      userId,
      candidate: { householdId: null, source: 'none' },
      initialized: true,
    });
  }, [userId, selectionReady]);
  return (
    <HCtx.Provider value={{
      households: list,
      isLoading: !!session && (!selectionReady || q.isLoading),
      error: q.error,
      refetch: () => void q.refetch(),
      current,
      select,
      clearSelection,
    }}>
      {children}
    </HCtx.Provider>
  );
}
export function useHousehold() {
  const c = useContext(HCtx);
  if (!c) throw new Error('useHousehold outside provider');
  return c;
}
