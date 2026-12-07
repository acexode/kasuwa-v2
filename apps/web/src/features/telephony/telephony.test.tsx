import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import telephony from '../../../messages/en/telephony.json';
import scripting from '../../../messages/en/scripting.json';
import { setAccessToken, setTenant } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import type { WidgetProps } from '@/features/layouts/types';
import { CallHistoryWidget } from './call-history-widget';
import { closeSidePanel, getSidePanelStack } from '@/shell/registry/side-panels';
import { ClickToCallButton } from './click-to-call';
import { flatten } from './disposition-form';
import { formatMapping, parseMapping, toDrafts, toPayload } from './dispositions-page';
import { RecordingPlayer } from './recording-player';
import { ScreenPopHost } from './screen-pop';
import type { DispositionNode } from './types';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, telephony, scripting };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

const node = (p: Partial<DispositionNode> & { code: string }): DispositionNode => ({
  id: p.code, label: p.code, wrapupSeconds: 0, requiredFields: [], mapping: [], callback: false, externalCode: null, category: null, position: 0, children: [], ...p,
});

beforeEach(() => { setAccessToken('tok'); setTenant('acme'); });
afterEach(() => { vi.unstubAllGlobals(); setAccessToken(null); setTenant(null); });

describe('disposition builder helpers', () => {
  it('round-trips mapping lines and reports bad ones', () => {
    const { rules, bad } = parseMapping('person.status=Customer\nnonsense\nopportunity.stage=WON');
    expect(rules).toEqual([{ target: 'person', field: 'status', value: 'Customer' }, { target: 'opportunity', field: 'stage', value: 'WON' }]);
    expect(bad).toEqual(['nonsense']);
    expect(formatMapping(rules)).toBe('person.status=Customer\nopportunity.stage=WON');
  });

  it('flattens a nested tree with parents first and rebuilds the PUT body', () => {
    const tree = [node({ code: 'sale', callback: false, children: [node({ code: 'upsell', requiredFields: ['notes', 'opportunity.stage'], mapping: [{ target: 'person', field: 'status', value: 'Customer' }] })] })];
    const drafts = toDrafts(tree);
    expect(drafts.map((d) => [d.code, d.parentCode])).toEqual([['sale', ''], ['upsell', 'sale']]);
    const p = toPayload(drafts);
    expect('nodes' in p && p.nodes[1]).toMatchObject({ code: 'upsell', parentCode: 'sale', requiredFields: ['notes', 'opportunity.stage'], mapping: [{ target: 'person', field: 'status', value: 'Customer' }] });
    expect(flatten(tree).map((n) => n.path)).toEqual(['sale', 'sale › upsell']);
    expect(toPayload([{ ...drafts[0]!, mapping: 'bad line' }])).toHaveProperty('errors');
  });
});

describe('ClickToCallButton', () => {
  it('posts the number and linked record', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/telephony/calls/click-to-call', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { callId: 'c1', externalCallId: 'x', status: 'dialing' } }); }));
    renderApp(<ClickToCallButton target={{ to: '+2348031234567', personId: 'p1' }} />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: /Call \+2348031234567/ }));
    await waitFor(() => expect(body).toEqual({ to: '+2348031234567', personId: 'p1' }));
  });
});

describe('Click to call preference', () => {
  afterEach(() => localStorage.clear());
  it('opens a WhatsApp chat instead of using the softphone when chosen', async () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ clickToCall: 'whatsapp' }));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    let posted = false;
    server.use(noRefresh, http.post('/api/v1/telephony/calls/click-to-call', () => { posted = true; return HttpResponse.json({ data: { callId: 'c1' } }); }));
    renderApp(<ClickToCallButton target={{ to: '+234 803 123 4567' }} />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: /Call/ }));
    expect(open).toHaveBeenCalledWith('https://wa.me/2348031234567', '_blank', 'noopener');
    expect(posted).toBe(false);
    open.mockRestore();
  });
});

describe('CallHistoryWidget', () => {
  it('lists the calls linked to the record', async () => {
    server.use(noRefresh, http.get('/api/v1/telephony/history/person/p1', () => HttpResponse.json({ data: [{ id: 'c1', direction: 'INBOUND', status: 'ENDED', fromNumber: '+2348031234567', toNumber: null, startedAt: new Date().toISOString(), durationSeconds: 60, dispositionCode: 'SALE', hasRecording: false }] })));
    // The widget only reads these props.
    renderApp(<CallHistoryWidget {...(({ object: 'person', recordId: 'p1' }) as unknown as WidgetProps)} />, { msgs });
    expect(await screen.findByText('+2348031234567')).toBeTruthy();
    expect(screen.getByText('SALE')).toBeTruthy();
  });
});

describe('RecordingPlayer', () => {
  it('overlays the server watermark on the audio', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    server.use(noRefresh, http.get('/api/v1/telephony/calls/c1/recording', () => new HttpResponse(new Blob(['RIFF']), { headers: { 'content-type': 'audio/wav', 'x-recording-watermark': encodeURIComponent('Ada · 2026-11-30 · c1') } })));
    renderApp(<RecordingPlayer callId="c1" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Load recording' }));
    expect((await screen.findByTestId('watermark')).textContent).toBe('Ada · 2026-11-30 · c1');
  });

  it('explains a 403', async () => {
    server.use(noRefresh, http.get('/api/v1/telephony/calls/c1/recording', () => new HttpResponse(null, { status: 403 })));
    renderApp(<RecordingPlayer callId="c1" />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: 'Load recording' }));
    expect(await screen.findByText('You are not allowed to play recordings.')).toBeTruthy();
  });
});

describe('screen-pop host', () => {
  it('shows the card when a screen-pop event arrives on the stream', async () => {
    const sources: FakeEventSource[] = [];
    class FakeEventSource {
      listeners = new Map<string, (e: MessageEvent) => void>();
      constructor(public url: string) { sources.push(this); }
      addEventListener(t: string, fn: (e: MessageEvent) => void) { this.listeners.set(t, fn); }
      removeEventListener(t: string) { this.listeners.delete(t); }
      close() { /* noop */ }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    renderApp(<ScreenPopHost />, { msgs });
    expect(sources[0]!.url).toBe('/api/v1/telephony/stream?access_token=tok&tenant=acme');
    act(() => {
      sources[0]!.listeners.get('screen-pop')!({ data: JSON.stringify({
        callId: 'c1', direction: 'INBOUND', number: '+2348031234567', contact: { id: 'p1', name: 'Ada Obi', companyName: 'Acme', jobTitle: 'CTO' },
        recentInteractions: [{ name: 'note.created', happenedAt: new Date().toISOString() }], openTickets: [{ id: 't1', subject: 'Router down', status: 'OPEN' }], extras: {}, resolvedInMs: 12,
      }) } as MessageEvent);
    });
    expect(await screen.findByText('Ada Obi')).toBeTruthy();
    expect(screen.getByText('Acme', { exact: false })).toBeTruthy();
    expect(screen.getByText('note.created')).toBeTruthy();
    expect(screen.getByText(/Router down/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Ada Obi')).toBeNull();
  });
});

describe('Open the caller record preference', () => {
  class Source {
    static last: Source | null = null;
    listeners = new Map<string, (e: MessageEvent) => void>();
    constructor() { Source.last = this; }
    addEventListener(t: string, fn: (e: MessageEvent) => void) { this.listeners.set(t, fn); }
    removeEventListener(t: string) { this.listeners.delete(t); }
    close() { /* noop */ }
  }
  const pop = { callId: 'c9', direction: 'INBOUND', number: '+2348031234567', contact: { id: 'p9', name: 'Ada Obi', companyName: null, jobTitle: null }, recentInteractions: [], openTickets: [], extras: {}, resolvedInMs: 5 };
  beforeEach(() => { closeSidePanel(); vi.stubGlobal('EventSource', Source); });
  afterEach(() => { closeSidePanel(); localStorage.clear(); });

  it('opens the caller record when a call comes in', async () => {
    renderApp(<ScreenPopHost />, { msgs });
    act(() => Source.last!.listeners.get('screen-pop')!({ data: JSON.stringify(pop) } as MessageEvent));
    await waitFor(() => expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview', props: { object: 'person', id: 'p9' } }));
  });

  it("shows how to say the caller's name", async () => {
    renderApp(<ScreenPopHost />, { msgs });
    act(() => Source.last!.listeners.get('screen-pop')!({ data: JSON.stringify({ ...pop, contact: { ...pop.contact, namePronunciation: 'AH-dah OH-bee' } }) } as MessageEvent));
    expect(await screen.findByText(/AH-dah OH-bee/)).toBeTruthy();
  });

  it('does nothing when the switch is off', async () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ openCallerRecord: false }));
    renderApp(<ScreenPopHost />, { msgs });
    act(() => Source.last!.listeners.get('screen-pop')!({ data: JSON.stringify(pop) } as MessageEvent));
    expect(await screen.findByText('Ada Obi')).toBeTruthy();
    expect(getSidePanelStack()).toHaveLength(0);
  });
});
