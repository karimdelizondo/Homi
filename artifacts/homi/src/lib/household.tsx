import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useListHouseholds, getListHouseholdsQueryKey, type Household } from '@workspace/api-client-react';
import { useAuth } from './auth';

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
  const { session } = useAuth();
  const q = useListHouseholds({
    query: { enabled: !!session, queryKey: getListHouseholdsQueryKey(), refetchInterval: 20000, refetchOnWindowFocus: true, retry: 1 },
  });
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem('homi.household'));
  const list = session ? q.data : undefined;
  const current = list?.find((h) => h.id === selected) ?? list?.[0];
  const select = useCallback((id: string) => {
    localStorage.setItem('homi.household', id);
    setSelected(id);
  }, []);
  const clearSelection = useCallback(() => {
    localStorage.removeItem('homi.household');
    setSelected(null);
  }, []);
  useEffect(() => {
    if (!session) {
      clearSelection();
      return;
    }
    if (!q.isSuccess || q.isFetching || !list) return;
    if (selected && list.some((household) => household.id === selected)) return;
    const fallback = list[0]?.id;
    if (fallback) select(fallback);
    else clearSelection();
  }, [session, q.isSuccess, q.isFetching, list, selected, select, clearSelection]);
  return (
    <HCtx.Provider value={{
      households: list,
      isLoading: !!session && q.isLoading,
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
