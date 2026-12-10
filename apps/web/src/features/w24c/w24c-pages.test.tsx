import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { messages, renderApp } from '@/test/render';
import { server } from '@/test/msw';
import w24cLeads from '../../../messages/en/w24cLeads.json';
import w24cSales from '../../../messages/en/w24cSales.json';
import { setFixtureVariant } from './fixture-data';
import { LeadCapturePage } from '../sales/lead-capture-page';
import { PeriodControls } from '../forecasting/period-controls';
import { RelationSections } from '../record-page/record-fields';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});
let flags: Set<string> | null = new Set(['SALES_ADMIN']);
vi.mock('@/features/settings/nav/use-flags', () => ({ useSettingsFlags: () => flags }));

const msgs = { ...messages, w24cLeads, w24cSales } as Record<string, unknown>;
const show = (ui: React.ReactElement) => renderApp(ui, { msgs });

beforeEach(() => {
  setFixtureVariant('populated');
  flags = new Set(['SALES_ADMIN']);
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/tenant', () => HttpResponse.json({ data: { me: { permissionFlags: [] } } })),
    http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: {} })),
  );
});

describe('lead capture settings', () => {
  it('shows the configured webhook with a masked secret', async () => {
    show(<LeadCapturePage />);
    expect(await screen.findByText(w24cLeads.capture['missed'].title)).toBeInTheDocument();
    expect(screen.getByText('…9c41')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w24cLeads.capture.rotate })).toBeInTheDocument();
  });
  it('offers to create a secret when none exists', async () => {
    setFixtureVariant('empty');
    show(<LeadCapturePage />);
    expect(await screen.findByText(w24cLeads.capture.notConfigured)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w24cLeads.capture.create })).toBeInTheDocument();
  });
  it('is closed to people without SALES_ADMIN', async () => {
    flags = new Set();
    show(<LeadCapturePage />);
    expect(await screen.findByText(w24cLeads.capture.adminOnly)).toBeInTheDocument();
  });
});

describe('forecast period controls', () => {
  const props = { periodId: 'q1', periodName: 'Q4 2026', lockAt: '2026-12-18T16:00:00.000Z', custom: false, locked: false, notSubmitted: 3 };
  it('offers remind and set-lock for an open period', async () => {
    show(<PeriodControls {...props} />);
    await userEvent.click(screen.getByRole('button', { name: w24cSales.period.menu }));
    expect(await screen.findByRole('menuitem', { name: 'Remind owners (3)' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: w24cSales.period.setLock })).toBeInTheDocument();
  });
  it('disables both once the period is locked', async () => {
    show(<PeriodControls {...props} locked />);
    await userEvent.click(screen.getByRole('button', { name: w24cSales.period.menu }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: w24cSales.period.setLock })).toHaveAttribute('aria-disabled', 'true'));
  });
  it('disables remind when everyone has submitted', async () => {
    show(<PeriodControls {...props} notSubmitted={0} />);
    await userEvent.click(screen.getByRole('button', { name: w24cSales.period.menu }));
    expect(await screen.findByRole('menuitem', { name: 'Remind owners (0)' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('record page related sections', () => {
  const obj = (apiName: string, labelPlural: string) => ({ id: apiName, apiName, labelSingular: labelPlural, labelPlural, icon: null, isActive: true, fields: [{ id: `${apiName}-f`, apiName: 'opportunityId', label: 'Deal', type: 'RELATION', isActive: true, relation: { targetObject: 'opportunity' } }] });
  beforeEach(() => {
    server.use(
      http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [obj('opportunitySplit', 'Deal splits'), obj('quote', 'Quotes')] })),
      http.get('/api/v1/records/:object', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false }, totalCount: 0 })),
    );
  });
  it('hides a related section another card already shows', async () => {
    show(<RelationSections object="opportunity" recordId="o1" hide={['opportunitySplit']} />);
    expect(await screen.findByRole('region', { name: 'Quotes' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Deal splits' })).not.toBeInTheDocument();
  });
  it('shows every related section when nothing is hidden', async () => {
    show(<RelationSections object="opportunity" recordId="o1" />);
    expect(await screen.findByRole('region', { name: 'Deal splits' })).toBeInTheDocument();
  });
});
