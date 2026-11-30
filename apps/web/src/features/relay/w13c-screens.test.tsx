import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import dataSettings from '../../../messages/en/dataSettings.json';
import forecasting from '../../../messages/en/forecasting.json';
import wsettings from '../../../messages/en/wsettings.json';
import payments from '../../../messages/en/payments.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { dayKey, whenText } from '../forecasting/lock-format';
import { ForecastPage } from '../forecasting/forecast-page';
import { SettingsForecastingPage } from '../forecasting/settings-forecasting-page';
import { PaymentsPage } from '../payments/payments-page';
import { SettingsPaymentsPage } from '../payments/settings-payments-page';
import { arrivalText } from '../payments/util';
import intg from '../../../messages/en/intg.json';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, payments, forecasting, dataSettings, wsettings, intg };
const signedIn = (flags: string[]) => [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'ada@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { id: 'u1', email: 'ada@acme.test', name: 'Ada', permissionFlags: flags, preferences: {} } })),
];

describe('date helpers', () => {
  it('names the payout arrival in its own zone, WAT for Lagos', () => {
    expect(arrivalText('2026-11-28T05:00:00Z', 'Africa/Lagos', 'en')).toBe('Sat 28 Nov, 06:00 WAT');
  });
  it('names a lock moment like the design', () => {
    expect(whenText('2026-12-04T16:00:00Z', 'Africa/Lagos', 'en')).toBe('Fri 4 Dec, 17:00');
  });
  it('compares calendar days in a zone', () => {
    expect(dayKey('2026-11-27T23:30:00Z', 'Africa/Lagos')).toBe('2026-11-28');
    expect(dayKey('2026-11-27T22:30:00Z', 'Africa/Lagos')).toBe('2026-11-27');
  });
});

const row = { id: 'p1', payer: 'Oyo Agro Allied', method: 'bank_transfer', provider: 'manual', reference: 'TRF-1', narration: null, amountMinor: '18000000', currency: 'NGN', status: 'SUCCEEDED', paidAt: '2026-11-27T09:42:00Z', invoice: null, suggestion: null };
const overview = (extra: Record<string, unknown>) => ({
  currency: 'NGN',
  summary: { receivedToday: { amountMinor: '128450000', count: 14, yesterdayMinor: '107220000' }, matchedToday: { amountMinor: '0', count: 0, invoices: 0 }, needsMatching: { amountMinor: '18000000', count: 1, oldestAt: null }, refundsMonth: { amountMinor: '0', count: 0 } },
  tabs: { needs: 1, today: 14, month: 186, refunds: 0, failed: 0 },
  providers: [{ provider: 'paystack', connected: true }, { provider: 'flutterwave', connected: true }],
  settlement: { bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', payoutDays: 'DAILY' },
  payout: { grossMinor: '128450000', refundsMinor: '0', feesMinor: '1926750', netMinor: '126523250', feesUnknown: false, arrivesAt: '2026-11-28T05:00:00Z', timeZone: 'Africa/Lagos' },
  needsMatching: [row], matchedToday: [],
  ...extra,
});

describe('payments page: next payout', () => {
  it('shows gross, fees, net to the bank and the arrival, and the settlement in the subtitle', async () => {
    server.use(...signedIn([]), http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: overview({}) })));
    renderApp(<PaymentsPage />, { msgs });
    expect(await screen.findByText('Paystack and Flutterwave connected · settles to GTBank ••4471 daily at 06:00')).toBeInTheDocument();
    expect(screen.getByText('Gross today')).toBeInTheDocument();
    expect(screen.getByText('Provider fees')).toBeInTheDocument();
    expect(screen.getByText('−₦19,267.50')).toBeInTheDocument();
    expect(screen.getByText('To GTBank ••4471')).toBeInTheDocument();
    expect(screen.getByText('₦1,265,232.50')).toBeInTheDocument();
    expect(screen.getByText('Arrives Sat 28 Nov, 06:00 WAT')).toBeInTheDocument();
    expect(screen.queryByText('Refunds', { selector: 'span' })).not.toBeInTheDocument();
  });

  it('adds a refunds line when money was refunded, and says when some fees are unknown', async () => {
    server.use(...signedIn([]), http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: overview({ payout: { grossMinor: '1000000', refundsMinor: '200000', feesMinor: '15000', netMinor: '785000', feesUnknown: true, arrivesAt: '2026-11-28T05:00:00Z', timeZone: 'Africa/Lagos' } }) })));
    renderApp(<PaymentsPage />, { msgs });
    expect(await screen.findByText('−₦2,000.00')).toBeInTheDocument();
    expect(screen.getByText('Refunds', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('₦7,850.00')).toBeInTheDocument();
    expect(screen.getByText(/Some payments have no fee yet/)).toBeInTheDocument();
  });

  it('asks an admin to add the settlement account when there is none, and members to ask an admin', async () => {
    const none = overview({ settlement: null, payout: { grossMinor: '128450000', refundsMinor: '0', feesMinor: '0', netMinor: '128450000', feesUnknown: false, arrivesAt: null, timeZone: null } });
    server.use(...signedIn(['COMMERCE_ADMIN']), http.get('/api/v1/payments/reconciliation', () => HttpResponse.json({ data: none })));
    const { unmount } = renderApp(<PaymentsPage />, { msgs });
    expect(await screen.findByText(/Add the settlement bank account in Settings/)).toBeInTheDocument();
    expect(screen.getByText('Paystack and Flutterwave connected')).toBeInTheDocument();
    unmount();
    server.use(...signedIn([]));
    renderApp(<PaymentsPage />, { msgs });
    expect(await screen.findByText('Ask an admin to add the settlement bank account.')).toBeInTheDocument();
  });
});

describe('settings payments: fees and settlement account', () => {
  const wire = (flags = ['COMMERCE_ADMIN']) => server.use(
    ...signedIn(flags),
    http.get('/api/v1/payments/providers', () => HttpResponse.json({ data: [{ provider: 'paystack', configured: true, isActive: true, publicKey: null, feePercentBps: 150, feeFlatMinor: '10000', feeCapMinor: '20000000' }] })),
    http.get('/api/v1/payments/settlement', () => HttpResponse.json({ data: { bankName: 'GTBank', accountLast4: '4471', payoutTime: '06:00', payoutDays: 'DAILY', timeZone: 'Africa/Lagos' } })),
  );

  it('loads the saved fee terms and sends them in minor units', async () => {
    let body: unknown;
    wire();
    server.use(http.put('/api/v1/payments/providers/paystack/fees', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    renderApp(<SettingsPaymentsPage />, { msgs });
    const pct = await screen.findByLabelText('Percent (%)');
    await waitFor(() => expect(pct).toHaveValue('1.5'));
    expect(screen.getByLabelText('Flat fee')).toHaveValue('100');
    expect(screen.getByLabelText('Cap (optional)')).toHaveValue('200000');
    await userEvent.clear(pct);
    await userEvent.type(pct, '1.4');
    await userEvent.click(screen.getByRole('button', { name: 'Save fee terms' }));
    await waitFor(() => expect(body).toEqual({ percentBps: 140, flatMinor: '10000', capMinor: '20000000' }));
  });

  it('refuses fee text that is not a number', async () => {
    wire();
    renderApp(<SettingsPaymentsPage />, { msgs });
    const pct = await screen.findByLabelText('Percent (%)');
    await waitFor(() => expect(pct).toHaveValue('1.5'));
    await userEvent.clear(pct);
    await userEvent.type(pct, 'abc');
    expect(screen.getByRole('button', { name: 'Save fee terms' })).toBeDisabled();
  });

  it('keeps only the last four digits of the account and saves the schedule', async () => {
    let body: unknown;
    wire();
    server.use(http.put('/api/v1/payments/settlement', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    renderApp(<SettingsPaymentsPage />, { msgs });
    const last4 = await screen.findByLabelText('Last 4 digits');
    await waitFor(() => expect(last4).toHaveValue('4471'));
    await userEvent.clear(last4);
    await userEvent.type(last4, '0123456789');
    expect(last4).toHaveValue('0123');
    await userEvent.clear(last4);
    await userEvent.type(last4, '99');
    expect(screen.getByRole('button', { name: 'Save settlement account' })).toBeDisabled();
    await userEvent.type(last4, '88');
    await userEvent.click(screen.getByRole('button', { name: 'Save settlement account' }));
    await waitFor(() => expect(body).toEqual({ bankName: 'GTBank', accountLast4: '9988', payoutTime: '06:00', payoutDays: 'DAILY', timeZone: 'Africa/Lagos' }));
  });
});

const z = { PIPELINE: 0, BEST_CASE: 0, COMMIT: 0, CLOSED: 0 };
const period = { id: 'q', name: 'Q4 2026', kind: 'QUARTER', startsOn: '2026-10-01', endsOn: '2026-12-31' };
const member = (id: string, name: string) => ({ memberId: id, name, own: z, rollup: z, adjusted: z, forecast: z, quota: 100000, quotaDerived: false, attainmentPct: 10, adjustedCategories: [] });
const lockOf = (extra: Record<string, unknown>) => ({ lockAt: '2026-12-04T16:00:00Z', custom: false, locked: false, reopenedUntil: null, reopenedBy: null, reopenReason: null, ...extra });
const wireForecast = (flags: string[], lock: ReturnType<typeof lockOf>, reminders: { memberId: string; sentAt: string }[] = []) => server.use(
  ...signedIn(flags),
  http.get('/api/v1/fiscal/periods', () => HttpResponse.json({ data: [period] })),
  http.get('/api/v1/fiscal/current', () => HttpResponse.json({ data: period })),
  http.get('/api/v1/forecast/trend', () => HttpResponse.json({ data: { weeks: 13, currentWeek: 9, closed: [0], daysLeft: 34 } })),
  http.get('/api/v1/forecast', ({ request }) => HttpResponse.json({ data: new URL(request.url).searchParams.get('view') === 'territory' ? { period, rows: [] } : {
    period, unassigned: z, totals: { quota: 200000, closed: 0, commit: 0, bestCase: 0, pipeline: 0 }, submissions: [{ memberId: 'm1', submittedAt: '2026-11-26T16:40:00Z' }], reminders, lock,
    rows: [member('m1', 'Tunde Bello'), member('m2', 'Kẹ́mi Adéyínká')],
  } })),
);

describe('forecast lock on the Forecast screen', () => {
  it('says when the period locks and that a reminder went out today', async () => {
    wireForecast([], lockOf({}), [{ memberId: 'm2', sentAt: new Date().toISOString() }]);
    renderApp(<ForecastPage />, { msgs });
    expect(await screen.findByText(/Q4 2026 · Oct 1 – Dec 31 · 1 of 2 submitted · locks Fri 4 Dec, 1[67]:00/)).toBeInTheDocument();
    expect(await screen.findByText('Reminder sent today')).toBeInTheDocument();
    expect(screen.queryByText('Reopen')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit team forecast' })).toBeEnabled();
  });

  it('names an older reminder by day and time', async () => {
    wireForecast([], lockOf({}), [{ memberId: 'm2', sentAt: '2026-11-24T10:00:00Z' }]);
    renderApp(<ForecastPage />, { msgs });
    expect(await screen.findByText(/Reminder sent Tue 24 Nov, 1\d:00/)).toBeInTheDocument();
  });

  it('shows "locked", closes submission, and offers Reopen to managers only', async () => {
    wireForecast([], lockOf({ locked: true, lockAt: '2026-11-20T16:00:00Z' }));
    const { unmount } = renderApp(<ForecastPage />, { msgs });
    expect(await screen.findByText(/· locked$/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/This forecast locked on Fri 20 Nov, 1[67]:00\. Ask a manager to reopen it to make changes\./);
    expect(screen.getByRole('button', { name: 'Submit team forecast' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument();
    unmount();

    let body: unknown;
    wireForecast(['FORECAST_ADJUST'], lockOf({ locked: true, lockAt: '2026-11-20T16:00:00Z' }));
    server.use(http.post('/api/v1/forecast/periods/q/reopen', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: lockOf({}) }); }));
    renderApp(<ForecastPage />, { msgs });
    expect(within(await screen.findByRole('status')).getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    await userEvent.type(await screen.findByLabelText('Reason'), 'Late deal');
    await userEvent.click(screen.getByRole('button', { name: 'Reopen forecast' }));
    await waitFor(() => expect(body).toEqual({ hours: 48, reason: 'Late deal' }));
  });

  it('shows when a reopened period closes again', async () => {
    wireForecast([], lockOf({ reopenedUntil: '2026-12-06T16:00:00Z' }));
    renderApp(<ForecastPage />, { msgs });
    expect(await screen.findByText(/· reopened until Sun 6 Dec, 1[67]:00$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit team forecast' })).toBeEnabled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('settings forecasting', () => {
  const settings = { stageMap: { WON: 'CLOSED' }, amountField: 'amount', dateField: 'closeDate', ownerField: 'ownerId', periodKind: 'QUARTER', lockWeekday: 5, lockTime: '17:00', lockWeeksBeforeEnd: 4, lockTimeZone: 'Africa/Lagos', reminderHours: 48 };

  it('saves the lock rule for revenue admins', async () => {
    let body: unknown;
    server.use(...signedIn(['REVENUE_ADMIN']), http.get('/api/v1/forecast/settings', () => HttpResponse.json({ data: settings })), http.put('/api/v1/forecast/settings', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: settings }); }));
    renderApp(<SettingsForecastingPage />, { msgs });
    const weeks = await screen.findByLabelText('Weeks before the period ends');
    await waitFor(() => expect(weeks).toHaveValue('4'));
    expect(screen.getByLabelText('Lock time')).toHaveValue('17:00');
    await userEvent.clear(weeks);
    await userEvent.type(weeks, '3');
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toMatchObject({ lockWeekday: 5, lockTime: '17:00', lockWeeksBeforeEnd: 3, reminderHours: 48, lockTimeZone: 'Africa/Lagos' }));
  });

  it('keeps everyone else out', async () => {
    server.use(...signedIn(['FORECAST_ADJUST']));
    renderApp(<SettingsForecastingPage />, { msgs });
    expect(await screen.findByText('Only revenue admins can change forecast settings.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Lock time')).not.toBeInTheDocument();
  });
});
