import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { RelChip } from '@/features/activities/linked-chips';
import { server } from '@/test/msw';
import { renderApp } from '@/test/render';
import { labelOf, labelOrNull } from './titles';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const callMeta = { apiName: 'call', labelIdentifierField: 'fromNumber' };

describe('labelOf for calls', () => {
  it('names an outbound call by the number dialled and an inbound call by the caller', () => {
    expect(labelOf(callMeta, { id: 'c1', direction: 'OUTBOUND', fromNumber: '+234800', toNumber: '+234806' }, 'x')).toBe('+234806');
    expect(labelOf(callMeta, { id: 'c2', direction: 'INBOUND', fromNumber: '+234806', toNumber: '+234800' }, 'x')).toBe('+234806');
  });
  it('falls back to whichever number exists, then to the id fragment', () => {
    expect(labelOf(callMeta, { id: 'c3', direction: 'OUTBOUND', fromNumber: '+234800', toNumber: null }, 'x')).toBe('+234800');
    expect(labelOf(callMeta, { id: 'c4', direction: 'INBOUND' }, 'c4')).toBe('c4');
  });
  it('leaves other objects on their label identifier field', () => {
    expect(labelOf({ apiName: 'quote', labelIdentifierField: 'name' }, { id: 'q', name: 'Q-1' }, 'x')).toBe('Q-1');
    expect(labelOrNull({ apiName: 'invoice', labelIdentifierField: 'invoiceNumber' }, { id: 'i', invoiceNumber: null })).toBeNull();
  });
});

const meta = (apiName: string, labelSingular: string, labelIdentifierField: string) => ({
  id: `o-${apiName}`, apiName, labelSingular, labelPlural: `${labelSingular}s`, icon: null, isSystem: false, isCustom: false, isActive: true, labelIdentifierField, fields: [],
});

function serve(object: string, m: ReturnType<typeof meta>, record: Record<string, unknown>) {
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [m], pageInfo: { endCursor: null, hasNextPage: false } })),
    http.post(`/api/v1/records/${object}/query`, () => HttpResponse.json({ data: [record], pageInfo: { endCursor: null, hasNextPage: false } })),
  );
}

describe('RelChip labels', () => {
  it('shows "Draft invoice" for an invoice with no number yet', async () => {
    serve('invoice', meta('invoice', 'Invoice', 'invoiceNumber'), { id: 'inv-1', invoiceNumber: null, status: 'DRAFT' });
    renderApp(<RelChip object="invoice" id="inv-1" />);
    expect(await screen.findByText('Draft invoice')).toBeTruthy();
  });
  it('keeps the number of an issued invoice', async () => {
    serve('invoice', meta('invoice', 'Invoice', 'invoiceNumber'), { id: 'inv-2', invoiceNumber: 'INV-0007', status: 'SENT' });
    renderApp(<RelChip object="invoice" id="inv-2" />);
    expect(await screen.findByText('INV-0007')).toBeTruthy();
  });
  it('shows "Untitled <object>" for another record with no label', async () => {
    serve('quote', meta('quote', 'Quote', 'name'), { id: 'q-1', name: null });
    renderApp(<RelChip object="quote" id="q-1" />);
    expect(await screen.findByText('Untitled Quote')).toBeTruthy();
  });
  it('shows the other party of a call', async () => {
    serve('call', meta('call', 'Call', 'fromNumber'), { id: 'call-1', direction: 'OUTBOUND', fromNumber: '+234800', toNumber: '+234806' });
    renderApp(<RelChip object="call" id="call-1" />);
    expect(await screen.findByText('+234806')).toBeTruthy();
  });
});
