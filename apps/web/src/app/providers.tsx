'use client';

import { LeaveGuardHost } from '@/shell/leave-guard-host';
import { QueryClientProvider } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Toaster, TooltipProvider, UiLabelsProvider } from '@kasuwa/ui';
import { AuthProvider } from '@/lib/auth';
import { PreferencesProvider, PreferencesSync } from '@/lib/preferences';
import { makeQueryClient } from '@/lib/query-client';
import { ThemeProvider } from '@/lib/theme';
import { ConfirmProvider } from '@/shell/confirm';
import { runLastUndo } from '@/shell/notify';
import { useShortcut } from '@/shell/shortcuts';

function ToasterWithI18n() {
  const t = useTranslations('common');
  useShortcut('mod+z', () => void runLastUndo(), { description: t('undo'), scope: 'global' });
  return <Toaster dismissLabel={t('close')} moreLabel={(count) => t('toastMore', { count })} />;
}

function UiLabelsWithI18n({ children }: { children: ReactNode }) {
  const t = useTranslations('common');
  return <UiLabelsProvider labels={{ search: t('search'), noResults: t('noResults') }}>{children}</UiLabelsProvider>;
}

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(makeQueryClient);
  return (
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <PreferencesProvider>
          <AuthProvider>
            <PreferencesSync />
            <TooltipProvider>
              <UiLabelsWithI18n>
                <ConfirmProvider>
                  <LeaveGuardHost />
                  {children}
                  <ToasterWithI18n />
                </ConfirmProvider>
              </UiLabelsWithI18n>
            </TooltipProvider>
          </AuthProvider>
        </PreferencesProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
