'use client';

import { Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DropdownMenu, IconButton, WallboardIcon } from '@kasuwa/ui';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'kasuwa.theme';

/** Inline script (rendered in <head>) so the theme applies before first paint: no flash. */
export const themeInitScript = `try{var t=localStorage.getItem('${KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

const Ctx = createContext<{ theme: ThemeChoice; setTheme: (t: ThemeChoice) => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeChoice>('system');
  useEffect(() => {
    try {
      const t = localStorage.getItem(KEY);
      if (t === 'light' || t === 'dark') setThemeState(t);
    } catch { /* storage blocked */ }
  }, []);
  const setTheme = useCallback((t: ThemeChoice) => {
    setThemeState(t);
    try {
      if (t === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, t);
    } catch { /* storage blocked */ }
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  }, []);
  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTheme must be used inside <ThemeProvider>');
  return c;
}

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  const t = useTranslations('shell.theme');
  const Icon = theme === 'dark' ? Moon : theme === 'light' ? Sun : WallboardIcon;
  return (
    <DropdownMenu
      trigger={<IconButton label={t('label')} icon={<Icon size={16} />} />}
      items={[
        { label: t('light'), icon: <Sun size={14} />, onSelect: () => setTheme('light') },
        { label: t('dark'), icon: <Moon size={14} />, onSelect: () => setTheme('dark') },
        { label: t('system'), icon: <WallboardIcon size={14} />, onSelect: () => setTheme('system') },
      ]}
    />
  );
}
