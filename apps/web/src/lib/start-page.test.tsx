import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider } from './preferences';
import { StartPageRedirect } from './start-page';
import { ThemeProvider } from './theme';
import { router } from '@/test/navigation-mock';

let path = '/acme';
vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => path, useParams: () => ({ tenant: 'acme' }) };
});

const mount = () => render(
  <NextIntlClientProvider locale="en" messages={{}}><ThemeProvider><PreferencesProvider><StartPageRedirect /></PreferencesProvider></ThemeProvider></NextIntlClientProvider>,
);

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); router.replace.mockClear(); path = '/acme'; });
afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

describe('start page preference', () => {
  it('sends the first visit to the workspace root on to the chosen page', () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ startPage: 'deals' }));
    mount();
    expect(router.replace).toHaveBeenCalledWith('/acme/objects/opportunity');
  });
  it('only does it once per session', () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ startPage: 'inbox' }));
    mount().unmount();
    mount();
    expect(router.replace).toHaveBeenCalledTimes(1);
  });
  it('leaves Home and deep links alone', () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ startPage: 'home' }));
    mount();
    expect(router.replace).not.toHaveBeenCalled();
    sessionStorage.clear();
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ startPage: 'tasks' }));
    path = '/acme/objects/person';
    mount();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
