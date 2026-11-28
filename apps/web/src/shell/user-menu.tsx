'use client';

import { Keyboard, Languages, Moon, Rows3 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Avatar, cn, DropdownMenu, type MenuItem, CheckIcon, ChevronsUpDownIcon, ExitIcon, OfflineIcon, RotateCcwIcon } from '@kasuwa/ui';
import { OPEN_CONNECTION_EVENT } from '@/features/offline/indicator';
import { LOCALES, LOCALE_NAMES } from '@/i18n/config';
import { useAuth } from '@/lib/auth';
import { usePreferences, type Density } from '@/lib/preferences';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import { resetRailLayout, useAgentState } from '@/navigation/shell-prefs';
import { setHelpOpen } from './command-menu-state';
import { useAgentLabel } from './agent-state';

const THEMES: ThemeChoice[] = ['light', 'dark', 'system'];
const DENSITIES: Density[] = ['compact', 'default', 'comfortable'];

/** Items for the account menu. Pure of hooks so the mobile sheet can reuse them. */
export function useAccountItems(): MenuItem[] {
  const t = useTranslations('shell');
  const to = useTranslations('offline');
  const locale = useLocale();
  const { signOut, state } = useAuth();
  const { theme, setTheme } = useTheme();
  const { density, save, setLocale } = usePreferences();
  const tick = (on: boolean) => (on ? <CheckIcon size={14} /> : <span className="size-3.5" />);
  return [
    { type: 'label', label: state.me?.user.email ?? '' },
    { label: t('theme.label'), icon: <Moon size={14} />, children: THEMES.map<MenuItem>((v) => ({ label: t(`theme.${v}`), icon: tick(v === theme), onSelect: () => setTheme(v) })) },
    { label: t('user.density'), icon: <Rows3 size={14} />, children: DENSITIES.map<MenuItem>((v) => ({ label: t(`user.densities.${v}`), icon: tick(v === density), onSelect: () => void save({ density: v }) })) },
    { label: t('language'), icon: <Languages size={14} />, children: LOCALES.map<MenuItem>((l) => ({ label: LOCALE_NAMES[l], icon: tick(l === locale), onSelect: () => void setLocale(l) })) },
    { label: to('connectionMenu'), icon: <OfflineIcon size={14} />, onSelect: () => window.dispatchEvent(new Event(OPEN_CONNECTION_EVENT)) },
    { type: 'separator' },
    { label: t('user.resetLayout'), icon: <RotateCcwIcon size={14} />, onSelect: resetRailLayout },
    { label: t('commands.shortcuts'), icon: <Keyboard size={14} />, shortcut: '?', onSelect: () => setHelpOpen(true) },
    { type: 'separator' },
    { label: t('signOut'), icon: <ExitIcon size={14} />, onSelect: () => void signOut() },
  ];
}

/** The person block at the foot of the rail. `collapsed` shows the avatar only. */
export function UserMenu({ tenant, collapsed = false, className }: { tenant: string; collapsed?: boolean; className?: string }) {
  const t = useTranslations('shell');
  const { state } = useAuth();
  const items = useAccountItems();
  const rec = useAgentState(tenant);
  const stateLabel = useAgentLabel(rec.state);
  const user = state.me?.user;
  const name = user?.name || user?.email || '?';
  return (
    <DropdownMenu
      items={items}
      className="k-rail-scope"
      trigger={
        <button
          type="button"
          aria-haspopup="menu"
          aria-label={t('userMenu')}
          className={cn(
            'flex items-center gap-2.5 rounded-xl bg-rail-card text-left shadow-[inset_0_0_0_1px_var(--k-rail-card-ring)] outline-none focus-visible:ring-2 focus-visible:ring-jade-glow',
            collapsed ? 'size-10 justify-center' : 'w-full p-2',
            className,
          )}
        >
          <Avatar name={name} size="md" className="bg-rail-active-bg text-rail-text-strong" />
          {!collapsed && (
            <>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base font-medium text-fg">{name}</span>
                <span className="truncate text-sm text-rail-label">{stateLabel}</span>
              </span>
              <ChevronsUpDownIcon size={14} className="shrink-0 text-rail-label" aria-hidden />
            </>
          )}
        </button>
      }
    />
  );
}
