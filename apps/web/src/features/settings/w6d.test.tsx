import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { messages, renderApp } from '@/test/render';
import { server } from '@/test/msw';
import { setAccessToken } from '@/lib/api';
import dataModel from '../../../messages/en/dataModel.json';
import wsettings from '../../../messages/en/wsettings.json';
import frDm from '../../../messages/fr/dataModel.json';
import frWs from '../../../messages/fr/wsettings.json';
import pcmDm from '../../../messages/pcm/dataModel.json';
import pcmWs from '../../../messages/pcm/wsettings.json';
import type { AdminObject } from '../data-model/admin-model';
import { canCreate, indexableFields, IndexesTab } from '../data-model/indexes-tab';
import { AppsHealthPanel, WorkersPanel, workerColor } from './admin/monitoring-panels';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, dataModel, wsettings };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const prep = () => { setAccessToken(null); server.use(noRefresh); };

describe('data model indexes tab', () => {
  const base = { isActive: true, isCustom: true, settings: {} };
  const object: AdminObject = {
    id: 'o-asset', apiName: 'asset', labelSingular: 'Asset', labelPlural: 'Assets', isCustom: true, isActive: true,
    fields: [
      { ...base, id: 'f-code', apiName: 'code', label: 'Code', type: 'TEXT' },
      { ...base, id: 'f-site', apiName: 'site', label: 'Site', type: 'ADDRESS' },
      { ...base, id: 'f-old', apiName: 'old', label: 'Old', type: 'TEXT', isActive: false },
    ],
  };

  it('offers only simple active fields and 1 to 4 picks', () => {
    expect(indexableFields(object.fields).map((f) => f.apiName)).toEqual(['code']);
    expect(canCreate([])).toBe(false);
    expect(canCreate(['a'])).toBe(true);
    expect(canCreate(['a', 'b', 'c', 'd', 'e'])).toBe(false);
  });

  it('lists custom and platform indexes and deletes a custom one after confirmation', async () => {
    prep();
    let deleted = '';
    server.use(
      http.get('/api/v1/metadata/objects/o-asset/indexes', () => HttpResponse.json({ data: [
        { name: 'custom_record_pkey', managed: false, id: null, fields: [], unique: true, status: 'system', error: null, definition: 'x', createdAt: null },
        { name: 'kx_1', managed: true, id: 'ix-1', fields: ['code'], unique: true, status: 'ready', error: null, definition: null, createdAt: '2026-11-01T00:00:00Z' },
        { name: 'kx_2', managed: true, id: 'ix-2', fields: ['code'], unique: false, status: 'failed', error: 'Existing records contain duplicate values', definition: null, createdAt: '2026-11-01T00:00:00Z' },
      ] })),
      http.delete('/api/v1/metadata/indexes/:id', ({ params }) => { deleted = String(params.id); return new HttpResponse(null, { status: 204 }); }),
    );
    renderApp(<IndexesTab object={object} />, { msgs });
    expect(await screen.findByText('Ready')).toBeTruthy();
    expect(screen.getByText('Existing records contain duplicate values')).toBeTruthy();
    expect(screen.getByText('Platform indexes (1)')).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: 'Delete index on Code' })[0]!);
    await userEvent.click(await screen.findByRole('button', { name: /^(Confirm|Delete|OK|Yes)/ }));
    await waitFor(() => expect(deleted).toBe('ix-1'));
  });

  it('keeps Create disabled until a field is picked', async () => {
    prep();
    server.use(http.get('/api/v1/metadata/objects/o-asset/indexes', () => HttpResponse.json({ data: [] })));
    renderApp(<IndexesTab object={object} />, { msgs });
    expect(await screen.findByText('No custom indexes yet.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Create index' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('admin monitoring panels', () => {
  it('shows app health and recent failures', async () => {
    prep();
    server.use(http.get('/api/v1/admin/apps/health', () => HttpResponse.json({ data: {
      apps: [
        { slug: 'invoicer', installs: 2, failed: 0, versions: ['1.0.0'], lastRunAt: '2026-11-27T08:00:00Z', lastJobAt: null, failedJobs7d: 0, functionRuns24h: 10, functionErrors24h: 3, status: 'attention', workspaces: [] },
        { slug: 'quiet', installs: 1, failed: 0, versions: ['0.2.0'], lastRunAt: null, lastJobAt: null, failedJobs7d: 0, functionRuns24h: 0, functionErrors24h: 0, status: 'healthy', workspaces: [] },
      ],
      recentFailures: [{ app: 'invoicer', kind: 'function:sync', message: 'boom', at: '2026-11-27T08:00:00Z', workspace: 'acme' }],
    } })));
    renderApp(<AppsHealthPanel />, { msgs });
    expect(await screen.findByText(/2 installations/)).toBeTruthy();
    expect(screen.getByText('Needs attention')).toBeTruthy();
    expect(screen.getByText('Healthy')).toBeTruthy();
    expect(screen.getByText('3 errors in 10 runs (24 h)')).toBeTruthy();
    expect(screen.getByText('boom')).toBeTruthy();
  });

  it('shows worker queues with their last failures', async () => {
    prep();
    server.use(http.get('/api/v1/admin/workers', () => HttpResponse.json({ data: [
      { name: 'outbox', counts: { waiting: 0, active: 0, failed: 2 }, lastCompletedAt: null, lastFailedAt: '2026-11-27T08:00:00Z', status: 'failing', recentFailures: [{ id: '7', name: 'send', reason: 'SMTP down', attemptsMade: 3, at: '2026-11-27T08:00:00Z' }] },
    ] })));
    renderApp(<WorkersPanel />, { msgs });
    expect(await screen.findByText('Failing')).toBeTruthy();
    expect(screen.getByText('send #7: SMTP down')).toBeTruthy();
    expect(screen.getByText('Last completed: never')).toBeTruthy();
    expect(workerColor('failing')).toBe('red');
    expect(workerColor('idle')).toBe('green');
  });
});

/** Every key added for this stream exists in French and Pidgin too. */
const keys = (o: unknown, prefix = ''): string[] =>
  o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)];

describe('translations', () => {
  const pairs: [string, unknown, unknown, unknown, string[]][] = [
    ['dataModel', dataModel, frDm, pcmDm, ['indexes.']],
    ['wsettings', wsettings, frWs, pcmWs, ['admin.workers.', 'admin.apps.', 'admin.tabs.workers', 'admin.tabs.apps', 'communication.overview.', 'communication.tabs.channels']],
  ];
  it.each(pairs)('%s is complete in fr and pcm', (_n, en, fr, pcm, prefixes) => {
    const mine = keys(en).filter((k) => prefixes.some((p) => k.startsWith(p)));
    expect(mine.length).toBeGreaterThan(0);
    expect(keys(fr)).toEqual(expect.arrayContaining(mine));
    expect(keys(pcm)).toEqual(expect.arrayContaining(mine));
  });
});
