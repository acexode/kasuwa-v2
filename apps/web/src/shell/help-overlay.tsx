'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { KbdShortcut, Modal, SearchIcon } from '@kasuwa/ui';
import { setHelpOpen, useHelpOpen } from './command-menu-state';
import { useCommandList, type CommandScope } from './registry/commands';
import { listShortcuts, useShortcutEntries } from './shortcuts';

const ORDER: CommandScope[] = ['global', 'record', 'selection'];

/** The "?" overlay: every registered shortcut (hooks and commands), grouped by scope, with a filter. */
export function HelpOverlay() {
  const t = useTranslations('shell.shortcuts');
  const open = useHelpOpen();
  const [filter, setFilter] = useState('');
  useShortcutEntries();
  useCommandList(); // re-render when registrations change
  const needle = filter.trim().toLowerCase();
  const all = open ? listShortcuts().filter((s) => !needle || s.description.toLowerCase().includes(needle) || s.combo.toLowerCase().includes(needle)) : [];
  return (
    <Modal open={open} onOpenChange={(o) => { setHelpOpen(o); if (!o) setFilter(''); }} label={t('title')} className="top-16! max-w-[880px]! rounded-menu">
      <div className="flex max-h-[80vh] flex-col">
        <div className="flex flex-wrap items-center gap-3 px-6 pt-[18px] pb-2">
          <h2 className="text-lg font-semibold text-ink">{t('title')}</h2>
          <label className="ml-auto flex h-[30px] items-center gap-2 rounded-menu px-2.5 text-base text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">
            <SearchIcon size={14} aria-hidden />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('filter')} aria-label={t('filter')} className="w-40 bg-transparent text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-slate" />
          </label>
        </div>
        <div className="grid gap-x-9 overflow-auto px-6 pb-4 md:grid-cols-2">
          {ORDER.map((scope) => {
            const list = all.filter((s) => s.scope === scope);
            if (!list.length) return null;
            return (
              <section key={scope} className="flex flex-col">
                <h3 className="border-b border-ring pt-3.5 pb-1.5 text-xs font-medium tracking-[0.06em] text-slate uppercase">{t(`scope.${scope}`)}</h3>
                <ul>
                  {list.map((s, i) => (
                    <li key={`${s.combo}-${i}`} className="flex h-[34px] items-center justify-between gap-3 border-b border-divider text-md">
                      <span className="truncate">{s.description}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        {s.combo.split(' ').map((part, j) => (
                          <span key={j} className="flex items-center gap-1">
                            {j > 0 && <span className="text-sm text-slate">{t('then')}</span>}
                            <KbdShortcut combo={part} />
                          </span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {open && all.length === 0 && <p className="col-span-full py-8 text-center text-md text-slate">{t('noMatch')}</p>}
        </div>
        <p className="border-t border-divider px-6 py-2.5 text-sm text-slate">{t('footer')}</p>
      </div>
    </Modal>
  );
}
