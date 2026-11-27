'use client';

import { useTranslations } from 'next-intl';
import { KbdShortcut, Modal } from '@kasuwa/ui';
import { setHelpOpen, useHelpOpen } from './command-menu-state';
import { useCommandList, type CommandScope } from './registry/commands';
import { listShortcuts, useShortcutEntries } from './shortcuts';

const ORDER: CommandScope[] = ['global', 'record', 'selection'];

/** The "?" overlay: lists every registered shortcut (hooks and commands), grouped by scope. */
export function HelpOverlay() {
  const t = useTranslations('shell.shortcuts');
  const open = useHelpOpen();
  useShortcutEntries();
  useCommandList(); // re-render when registrations change
  const all = open ? listShortcuts() : [];
  return (
    <Modal open={open} onOpenChange={setHelpOpen} label={t('title')}>
      <div className="max-h-[70vh] overflow-auto p-4">
        <h2 className="mb-3 text-md font-semibold">{t('title')}</h2>
        {ORDER.map((scope) => {
          const list = all.filter((s) => s.scope === scope);
          if (!list.length) return null;
          return (
            <section key={scope} className="mb-4">
              <h3 className="mb-1 text-xs font-medium text-fg-subtle uppercase">{t(`scope.${scope}`)}</h3>
              <ul>
                {list.map((s, i) => (
                  <li key={`${s.combo}-${i}`} className="flex items-center justify-between py-1 text-base">
                    <span>{s.description}</span>
                    <span className="flex items-center gap-1">
                      {s.combo.split(' ').map((part, j) => (
                        <span key={j} className="flex items-center gap-1">
                          {j > 0 && <span className="text-xs text-fg-subtle">{t('then')}</span>}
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
      </div>
    </Modal>
  );
}
