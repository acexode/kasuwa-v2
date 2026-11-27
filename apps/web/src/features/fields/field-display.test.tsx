import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { FieldMetadata } from '@/lib/contracts';
import { server } from '@/test/msw';
import { renderApp } from '@/test/render';
import { addressLine, domainOf, FieldDisplay, formatDuration, hrefOf, phoneLabel, richTextPlain } from './field-display';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const f = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false } });
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('display helpers', () => {
  it('formats durations, addresses, urls, phones and rich text', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(5405)).toBe('1h 30m 5s');
    expect(formatDuration(-1)).toBe('');
    expect(addressLine({ street1: '1 Marina', city: 'Lagos', state: 'Lagos', country: 'Nigeria', street2: null })).toBe('1 Marina, Lagos, Lagos, Nigeria');
    expect(domainOf('https://www.example.com/a?b=1')).toBe('example.com');
    expect(domainOf('example.org')).toBe('example.org');
    expect(hrefOf('example.org')).toBe('https://example.org');
    expect(hrefOf('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(phoneLabel('+234', '801 234 5678')).toBe('+234 801 234 5678');
    expect(richTextPlain({ markdown: '# Title\n\nSome **bold** [link](http://x.y) text' })).toBe('Title Some bold link text');
  });
});

describe('FieldDisplay per type', () => {
  it('shows an actor by name and never as JSON', () => {
    renderApp(<FieldDisplay field={f('createdBy', 'ACTOR')} value={{ id: 'abc', name: 'Ada Obi', source: 'MANUAL' }} />);
    expect(screen.getByText('Ada Obi')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{|source|MANUAL/);
  });

  it('names a machine actor by its source when it has no name', () => {
    renderApp(<FieldDisplay field={f('createdBy', 'ACTOR')} value={{ source: 'WORKFLOW', name: '' }} />);
    expect(screen.getByText('Workflow')).toBeInTheDocument();
  });

  it('renders select and multi-select as coloured tags, collapsing overflow in compact mode', () => {
    const options = [{ value: 'A', label: 'Alpha', color: 'green' }, { value: 'B', label: 'Beta' }, { value: 'C', label: 'Gamma' }];
    const { unmount } = renderApp(<FieldDisplay field={f('s', 'SELECT', { options })} value="A" />);
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    unmount();
    renderApp(<FieldDisplay field={f('m', 'MULTI_SELECT', { options })} value={['A', 'B', 'C']} mode="compact" />);
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.queryByText('Gamma')).not.toBeInTheDocument();
    expect(screen.getByText('+1')).toBeInTheDocument();
  });

  it('renders emails and phones as links, links as external chips', () => {
    renderApp(
      <>
        <FieldDisplay field={f('e', 'EMAILS')} value={{ primaryEmail: 'ada@acme.co', additionalEmails: ['bo@acme.co'] }} />
        <FieldDisplay field={f('p', 'PHONES')} value={{ primaryPhoneCallingCode: '+234', primaryPhoneNumber: '801 234 5678', additionalPhones: [] }} />
        <FieldDisplay field={f('l', 'LINKS')} value={{ primaryLinkUrl: 'https://www.acme.co/about', secondaryLinks: [] }} />
      </>,
    );
    expect(screen.getByRole('link', { name: 'ada@acme.co' })).toHaveAttribute('href', 'mailto:ada@acme.co');
    expect(screen.getByRole('link', { name: 'bo@acme.co' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+234 801 234 5678' })).toHaveAttribute('href', 'tel:+2348012345678');
    const link = screen.getByRole('link', { name: 'acme.co' });
    expect(link).toHaveAttribute('href', 'https://www.acme.co/about');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('renders rating, boolean, currency with code, duration, address and geolocation', () => {
    renderApp(
      <>
        <FieldDisplay field={f('r', 'RATING')} value={3} />
        <FieldDisplay field={f('b', 'BOOLEAN')} value={true} />
        <FieldDisplay field={f('c', 'CURRENCY')} value={{ amountMinor: '1250000', currencyCode: 'NGN' }} />
        <FieldDisplay field={f('d', 'DURATION')} value={3660} />
        <FieldDisplay field={f('a', 'ADDRESS')} value={{ street1: '1 Marina', city: 'Lagos' }} />
        <FieldDisplay field={f('g', 'GEOLOCATION')} value={{ lat: 6.45, lng: 3.39 }} />
      </>,
    );
    expect(screen.getByRole('img', { name: '3 of 5 stars' })).toBeInTheDocument();
    expect(screen.getByText('Yes')).toBeInTheDocument();
    expect(screen.getByText('NGN')).toBeInTheDocument();
    expect(screen.getByText('1h 1m')).toBeInTheDocument();
    expect(screen.getByText('1 Marina, Lagos')).toBeInTheDocument();
    expect(screen.getByText('6.45000, 3.39000')).toBeInTheDocument();
  });

  it('shows a dash (or the given placeholder) for empty values', () => {
    const { unmount } = renderApp(<FieldDisplay field={f('t', 'TEXT')} value={null} />);
    expect(screen.getByText('–')).toBeInTheDocument();
    unmount();
    renderApp(<FieldDisplay field={f('t', 'MULTI_SELECT')} value={[]} empty={<i>nothing</i>} />);
    expect(screen.getByText('nothing')).toBeInTheDocument();
  });

  it('keeps raw JSON for RAW_JSON only and a short id for a bare UUID', () => {
    const { unmount } = renderApp(<FieldDisplay field={f('j', 'RAW_JSON')} value={{ a: 1 }} mode="compact" />);
    expect(screen.getByText('{"a":1}')).toBeInTheDocument();
    unmount();
    renderApp(<FieldDisplay field={f('u', 'UUID')} value="12345678-aaaa-bbbb-cccc-1234567890ab" />);
    expect(screen.getByText('12345678')).toBeInTheDocument();
  });
});

describe('reference titles', () => {
  it('resolves relation chips for many cells with one request per target', async () => {
    let companyQueries: { filter: { id: { in: string[] } } }[] = [];
    let memberCalls: string[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([{ id: 'o-c', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', icon: 'building', labelIdentifierField: 'name', isActive: true, isSystem: true, isCustom: false, fields: [] }])),
      http.post('/api/v1/records/company/query', async ({ request }) => {
        const body = (await request.json()) as { filter: { id: { in: string[] } } };
        companyQueries.push(body);
        return page(body.filter.id.in.map((id) => ({ id, name: id === 'c-1' ? 'Initech' : 'Globex' })));
      }),
      http.get('/api/v1/members/directory', ({ request }) => {
        memberCalls.push(new URL(request.url).searchParams.get('ids') ?? '');
        return HttpResponse.json({ data: [{ id: 'm-1', name: 'Ada Obi', email: 'ada@x.co' }] });
      }),
    );
    const company = f('companyId', 'RELATION', { relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } });
    const owner = f('ownerId', 'RELATION', { relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } });
    renderApp(
      <ul>
        <li data-testid="r1"><FieldDisplay field={company} value="c-1" mode="compact" /><FieldDisplay field={owner} value="m-1" mode="compact" /></li>
        <li data-testid="r2"><FieldDisplay field={company} value="c-2" mode="compact" /><FieldDisplay field={owner} value="m-1" mode="compact" /></li>
        <li data-testid="r3"><FieldDisplay field={company} value="c-1" mode="compact" /></li>
      </ul>,
    );
    expect(await screen.findAllByText('Initech')).toHaveLength(2);
    expect(await screen.findByText('Globex')).toBeInTheDocument();
    expect(await screen.findAllByText('Ada Obi')).toHaveLength(2);
    // the raw ids never appear
    expect(document.body.textContent).not.toMatch(/c-1|c-2|m-1/);
    await waitFor(() => expect(companyQueries).toHaveLength(1));
    expect([...companyQueries[0]!.filter.id.in].sort()).toEqual(['c-1', 'c-2']);
    expect(memberCalls).toEqual(['m-1']);
    // the company chip links to the record page
    expect(within(screen.getByTestId('r2')).getByRole('link', { name: 'Globex' })).toHaveAttribute('href', '/acme/objects/company/c-2');
    companyQueries = [];
    memberCalls = [];
  });

  it('shows a short id (never JSON) for a record that no longer resolves, and a programme by name', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([{ id: 'o-c', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', labelIdentifierField: 'name', isActive: true, isSystem: true, isCustom: false, fields: [] }])),
      http.post('/api/v1/records/company/query', () => page([])),
      http.get('/api/v1/programmes', () => HttpResponse.json({ data: [{ id: 'p-1', name: 'Lagos Sales' }] })),
    );
    renderApp(
      <>
        <FieldDisplay field={f('companyId', 'RELATION', { relation: { targetObject: 'company' } })} value="deadbeef-0000-0000-0000-000000000000" />
        <FieldDisplay field={f('programmeId', 'UUID', { isSystem: true })} value="p-1" />
      </>,
    );
    expect(await screen.findByText('deadbeef')).toBeInTheDocument();
    expect(await screen.findByText('Lagos Sales')).toBeInTheDocument();
  });
});
