import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import forms from '../../../messages/en/forms.json';
import marketing from '../../../messages/en/marketing.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { audienceOf, FormsPage } from './forms-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, marketing, forms };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const form = (over: Record<string, unknown>) => ({ id: 'f1', name: 'Old form', slug: 'old-form', status: 'published', target: 'lead', fields: [], settings: {}, submitCount: 0, ...over });

describe('form audience setting', () => {
  it('keeps what a form without an audience always did', () => {
    expect(audienceOf({ target: 'contact', settings: {} })).toBe('contact');
    expect(audienceOf({ target: 'lead', settings: {} })).toBe('lead');
    expect(audienceOf({ target: 'lead', settings: { audience: 'lead_and_contact' } })).toBe('lead_and_contact');
  });

  it('saves a new form with the chosen audience and a notice basis', async () => {
    let body: { target?: string; settings?: Record<string, unknown> } | undefined;
    server.use(
      noRefresh,
      http.get('/api/v1/records/marketingForm', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/records/marketingForm', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: { id: 'n1' } }, { status: 201 }); }),
    );
    renderApp(<FormsPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Form name'), 'Launch list');
    await userEvent.click(screen.getByRole('combobox', { name: 'Submissions create' }));
    await userEvent.click(await screen.findByRole('option', { name: 'A lead and a contact' }));
    expect(screen.getByText(/also creates a lead through duplicate matching/)).toBeTruthy();
    await userEvent.click(screen.getByRole('combobox', { name: 'Basis for processing' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Legitimate interest' }));
    await userEvent.type(screen.getByLabelText('Notice version'), 'v3');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body!.target).toBe('lead');
    expect(body!.settings).toMatchObject({ audience: 'lead_and_contact', privacyNotice: { lawfulBasis: 'LEGITIMATE_INTEREST', version: 'v3' } });
  });

  it('opens an existing contact form as "A contact" and does not change it on save', async () => {
    let body: { target?: string; settings?: Record<string, unknown> } | undefined;
    server.use(
      noRefresh,
      http.get('/api/v1/records/marketingForm', () => HttpResponse.json({ data: [form({ target: 'contact' })] })),
      http.patch('/api/v1/records/marketingForm/f1', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: { id: 'f1' } }); }),
    );
    renderApp(<FormsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit form' }));
    expect(within(screen.getByRole('combobox', { name: 'Submissions create' })).getByText('A contact')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body!.target).toBe('contact');
    expect(body!.settings).toMatchObject({ audience: 'contact' });
    expect(body!.settings).not.toHaveProperty('privacyNotice');
  });
});
