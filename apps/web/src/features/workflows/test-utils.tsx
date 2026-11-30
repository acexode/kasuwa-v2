import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import approvals from '../../../messages/en/approvals.json';
import blueprint from '../../../messages/en/blueprint.json';
import developers from '../../../messages/en/developers.json';
import intg from '../../../messages/en/intg.json';
import workflows from '../../../messages/en/workflows.json';
import wsettings from '../../../messages/en/wsettings.json';
import { ConfirmProvider } from '@/shell/confirm';

const messages = { workflows, approvals, blueprint, developers, intg, wsettings };

/** Node's fetch needs absolute URLs; point the app's relative /api/v1 calls at a fake origin MSW can match with `*\/api/v1/...`. */
export function useAbsoluteFetch() {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => real(typeof input === 'string' ? new URL(input, 'http://localhost').toString() : input, init));
}

export function renderWithApp(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}><ConfirmProvider>{ui}</ConfirmProvider></NextIntlClientProvider>
    </QueryClientProvider>,
  );
}
