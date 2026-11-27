import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import buttonsMsgs from '../../../messages/en/buttons.json';
import sandboxesMsgs from '../../../messages/en/sandboxes.json';
import offlineMsgs from '../../../messages/en/offline.json';
import { ButtonsBar, safeHref } from '@/features/buttons/buttons-bar';
import { DiffList } from '@/features/sandboxes/sandboxes-page';
import { OfflineIndicator } from '@/features/offline/indicator';
import { memoryStore, setAppStore } from '@/features/offline/store';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('custom buttons bar', () => {
  const msgs = { ...messages, buttons: buttonsMsgs };
  it('allows only safe link targets', () => {
    for (const ok of ['https://a.test', 'mailto:a@b.test', 'tel:+234', '/x']) expect(safeHref(ok)).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.test', '']) expect(safeHref(bad)).toBe(false);
  });
  it('renders server-approved buttons, confirms, runs and opens the URL', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    server.use(
      noRefresh,
      http.get('/api/v1/buttons', ({ request }) => {
        const u = new URL(request.url);
        expect(u.searchParams.get('recordId')).toBe('r1');
        return HttpResponse.json({ data: [{ id: 'b1', label: 'Search web', icon: null, actionType: 'URL', confirmMessage: 'Open the search?', openInNewTab: true, href: 'https://x.test' }] });
      }),
      http.post('/api/v1/buttons/b1/run', () => HttpResponse.json({ data: { kind: 'url', url: 'https://x.test/?q=Acme', newTab: true } })),
    );
    renderApp(<ButtonsBar object="company" placement="RECORD" recordId="r1" />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Search web' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://x.test/?q=Acme', '_blank', 'noopener,noreferrer'));
    open.mockRestore();
  });
  it('refuses to open an unsafe URL even if the server returned one', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    let ran = false;
    server.use(
      noRefresh,
      http.get('/api/v1/buttons', () => HttpResponse.json({ data: [{ id: 'b1', label: 'Bad', icon: null, actionType: 'URL', confirmMessage: null, openInNewTab: true, href: null }] })),
      http.post('/api/v1/buttons/b1/run', () => { ran = true; return HttpResponse.json({ data: { kind: 'url', url: 'javascript:alert(1)', newTab: true } }); }),
    );
    renderApp(<ButtonsBar object="company" placement="RECORD" recordId="r1" />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Bad' }));
    await waitFor(() => expect(ran).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });
  it('renders nothing when no buttons apply', async () => {
    server.use(noRefresh, http.get('/api/v1/buttons', () => HttpResponse.json({ data: [] })));
    const { container } = renderApp(<ButtonsBar object="company" placement="LIST" recordIds={[]} />, { msgs });
    await waitFor(() => expect(container.querySelector('[role="group"]')).toBeNull());
  });
});

describe('sandbox diff', () => {
  it('lists each change and flags what is never applied', () => {
    renderApp(
      <DiffList diff={{ isEmpty: false, summary: { create: 1, update: 1, delete: 1 }, changes: [
        { collection: 'objects', key: 'project', op: 'create', destructive: false },
        { collection: 'objects.fields', key: 'project.phase', op: 'update', destructive: true, note: 'type change' },
        { collection: 'views', key: 'project/All', op: 'delete', destructive: true, note: 'x' },
      ] }} />,
      { msgs: { ...messages, sandboxes: sandboxesMsgs } },
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('project.phase')).toBeInTheDocument();
    expect(screen.getAllByText('not applied')).toHaveLength(2);
  });
  it('says so when nothing differs', () => {
    renderApp(<DiffList diff={{ isEmpty: true, summary: { create: 0, update: 0, delete: 0 }, changes: [] }} />, { msgs: { ...messages, sandboxes: sandboxesMsgs } });
    expect(screen.getByText(/already matches/)).toBeInTheDocument();
  });
});

describe('offline indicator', () => {
  it('shows pending writes and lets the user toggle low-bandwidth mode', async () => {
    const store = memoryStore();
    setAppStore(store);
    await store.put('queue', 'j1', { id: 'j1', tenant: 't', method: 'PATCH', path: '/records/person/1', label: 'person 1', createdAt: 1, status: 'conflict', error: 'x' });
    server.use(noRefresh);
    renderApp(<OfflineIndicator />, { msgs: { ...messages, offline: offlineMsgs } });
    const trigger = await screen.findByRole('button', { name: /1 change waiting to sync/ });
    await userEvent.click(trigger);
    expect(await screen.findByText('Someone changed this record while you were offline.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep my change' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Low-bandwidth mode' }));
    expect(document.documentElement.dataset.lowBandwidth).toBe('on');
    localStorage.clear();
  });
});

describe('catalogs', () => {
  const NS = ['offline', 'esign', 'documents', 'buttons', 'checkin', 'sandboxes', 'map', 'views'];
  type Json = { [k: string]: string | Json };
  const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(__dirname, '../../../messages', loc, `${ns}.json`), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');
  it.each(['fr', 'pcm'])('%s has every English key with the same ICU arguments', (loc) => {
    for (const ns of NS) {
      const en = Object.fromEntries(flat(load('en', ns)));
      const tr = Object.fromEntries(flat(load(loc, ns)));
      expect(Object.keys(tr).sort(), `${loc}/${ns}`).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) expect(args(tr[k]!), `${loc}/${ns}.${k}`).toBe(args(v));
    }
  });
});
