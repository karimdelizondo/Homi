import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import {
  readAppearanceMode,
  writeAppearanceMode,
  type AppearanceMode,
} from '@/lib/appearance-preferences';

export const HOMI_THEMES = [
  {
    id: 'sage-peach',
    name: 'Sage & Peach',
    colors: {
      primary: '#34483D',
      secondary: '#A8C7A1',
      background: '#F7F3E9',
      accent: '#E8B7A0',
      surface: '#FFFFFF',
    },
  },
  {
    id: 'blueberry-sky',
    name: 'Blueberry & Sky',
    colors: {
      primary: '#243B63',
      secondary: '#879BE8',
      background: '#F4F7FD',
      accent: '#B7D9F2',
      surface: '#FFFFFF',
    },
  },
  {
    id: 'rose-berry',
    name: 'Rose & Berry',
    colors: {
      primary: '#67364E',
      secondary: '#D88FA6',
      background: '#FFF4F5',
      accent: '#E8A08F',
      surface: '#FFFFFF',
    },
  },
] as const;

export type HomiTheme = (typeof HOMI_THEMES)[number]['id'];
const DEFAULT_THEME: HomiTheme = 'sage-peach';
const THEME_IDS = new Set<string>(HOMI_THEMES.map((theme) => theme.id));
const STORAGE_PREFIX = 'homi.theme.v1.';

function storageKey(userId: string) {
  return `${STORAGE_PREFIX}${userId}`;
}

function readUserTheme(userId: string | null): HomiTheme {
  if (!userId) return DEFAULT_THEME;
  try {
    const stored = localStorage.getItem(storageKey(userId));
    return stored && THEME_IDS.has(stored) ? (stored as HomiTheme) : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

type ThemeContextValue = {
  activeTheme: HomiTheme;
  setTheme: (theme: HomiTheme) => void;
  appearanceMode: AppearanceMode;
  setAppearanceMode: (mode: AppearanceMode) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [activeTheme, setActiveTheme] = useState<HomiTheme>(DEFAULT_THEME);
  const [appearanceMode, setAppearanceModeState] = useState<AppearanceMode>('light');
  const [loadedFor, setLoadedFor] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setActiveTheme(readUserTheme(userId));
    setAppearanceModeState(readAppearanceMode(userId));
    setLoadedFor(userId);
  }, [userId]);

  useEffect(() => {
    if (loadedFor !== userId) return;
    document.documentElement.dataset.homiTheme = activeTheme;
    document.documentElement.classList.toggle('dark', appearanceMode === 'dark');
  }, [activeTheme, appearanceMode, loadedFor, userId]);

  const setTheme = useCallback((next: HomiTheme) => {
    setActiveTheme(next);
    if (loadedFor !== userId) return;
    document.documentElement.dataset.homiTheme = next;
    if (!userId) return;
    try {
      localStorage.setItem(storageKey(userId), next);
    } catch {
      // The theme still applies for this session when browser storage is unavailable.
    }
  }, [loadedFor, userId]);

  const setAppearanceMode = useCallback((next: AppearanceMode) => {
    setAppearanceModeState(next);
    if (loadedFor !== userId) return;
    document.documentElement.classList.toggle('dark', next === 'dark');
    writeAppearanceMode(userId, next);
  }, [loadedFor, userId]);

  const value = useMemo(
    () => ({ activeTheme, setTheme, appearanceMode, setAppearanceMode }),
    [activeTheme, setTheme, appearanceMode, setAppearanceMode],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider');
  return context;
}
