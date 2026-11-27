'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Toaster, TooltipProvider } from '@kasuwa/ui';
import { AuthProvider } from '@/lib/auth';
import { PreferencesProvider, PreferencesSync } from '@/lib/preferences';
import { makeQueryClient } from '@/lib/query-client';
import { ThemeProvider } from '@/lib/theme';
import { ConfirmProvider } from '@/shell/confirm';

function ToasterWithI18n() {
  const t = useTranslations('common');
  return <Toaster dismissLabel={t('close')} />;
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
              <ConfirmProvider>
                {children}
                <ToasterWithI18n />
              </ConfirmProvider>
            </TooltipProvider>
          </AuthProvider>
        </PreferencesProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
