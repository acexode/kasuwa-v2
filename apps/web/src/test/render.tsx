import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { TooltipProvider } from '@kasuwa/ui';
import access from '../../messages/en/access.json';
import auth from '../../messages/en/auth.json';
import common from '../../messages/en/common.json';
import fields from '../../messages/en/fields.json';
import home from '../../messages/en/home.json';
import nav from '../../messages/en/nav.json';
import objects from '../../messages/en/objects.json';
import preferences from '../../messages/en/preferences.json';
import shell from '../../messages/en/shell.json';
import w20b from '../../messages/en/w20b.json';
import w24d from '../../messages/en/w24d.json';
import you from '../../messages/en/you.json';
import { AuthProvider } from '@/lib/auth';
import { PreferencesProvider } from '@/lib/preferences';
import { ThemeProvider } from '@/lib/theme';
import { ConfirmProvider } from '@/shell/confirm';

export const messages = { access, auth, common, fields, home, nav, objects, preferences, shell, w20b, w24d, you };

/** Render with the same providers the app uses (en catalog, fresh QueryClient). */
export function renderApp(ui: ReactElement, { locale = 'en', msgs = messages }: { locale?: string; msgs?: Record<string, unknown> } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale={locale} messages={msgs}>
        <ThemeProvider>
          <PreferencesProvider>
            <AuthProvider>
              <TooltipProvider>
                <ConfirmProvider>{ui}</ConfirmProvider>
              </TooltipProvider>
            </AuthProvider>
          </PreferencesProvider>
        </ThemeProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}
