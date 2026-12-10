import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { messages, renderApp } from '@/test/render';
import { server } from '@/test/msw';
import compliance from '../../../messages/en/compliance.json';
import w24cConsent from '../../../messages/en/w24cConsent.json';
import w24cLeads from '../../../messages/en/w24cLeads.json';
import w24cMarketing from '../../../messages/en/w24cMarketing.json';
import w24cSales from '../../../messages/en/w24cSales.json';
import mktA from '../../../messages/en/mktA.json';
import w24cSegments from '../../../messages/en/w24cSegments.json';
import w24cSequences from '../../../messages/en/w24cSequences.json';
import { serve } from './test-routes';
import { SegmentHistoryCard } from '../segments/segment-history-card';
import { SequenceEnrolments, SequenceStatsTab } from '../sequences/sequence-enrolments';
import { TopicUnsubscribesCard } from '../channels/topic-unsubscribes-card';
import { BroadcastLiveCard } from '../marketing/broadcast-live-card';
import { AttendanceCard, CloseOutEventButton } from '../marketing/event-closeout';
import { JourneyPeopleCard } from '../marketing/journey-people-card';
import { ContactMarketingCard } from '../record-page/contact-marketing-card';
import { ConsentManageSheet } from '../compliance/consent-manage';
import { ContactPointCard } from '../compliance/contact-point-card';
import { LeadConsentCard } from '../compliance/lead-consent-card';
import { LeadAssignCard } from '../sales/lead-assign-card';
import { DealSplitsCard } from '../sales/deal-splits-card';
import { HouseholdMembersCard } from '../sales/household-members-card';
import { DistributeLeadSheet } from '../partners/distribute-lead-sheet';
import { MdfClaimForm } from '../partners/mdf-claim-form';
import { BulkTagsDialog } from '../views/bulk-tags-dialog';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

vi.mock('../portal/portal-context', async (orig) => ({ ...(await orig<typeof import('../portal/portal-context')>()), usePortal: () => ({ tenant: 'acme', portal: 'p' }) }));

const msgs = { ...messages, mktA, compliance, w24cConsent, w24cLeads, w24cMarketing, w24cSales, w24cSegments, w24cSequences } as Record<string, unknown>;
const show = (ui: React.ReactElement) => renderApp(ui, { msgs });

/** Everything allowed, or `update` refused on every object and the flags removed. */
function access(allowed: boolean) {
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/tenant', () => HttpResponse.json({ data: { me: { permissionFlags: allowed ? ['MARKETING_SEND', 'MARKETING_MANAGE', 'SALES_ADMIN', 'SEQUENCES_MANAGE', 'CONSENT_MANAGE', 'PARTNERS_MANAGE', 'FORECAST_ADJUST'] : [] } } })),
    http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: Object.fromEntries(['person', 'lead', 'opportunity', 'company', 'household', 'sequence'].map((o) => [o, { read: true, create: allowed, update: allowed, softDelete: allowed, destroy: allowed }])) })),
    http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Adaeze Nwosu', email: 'a@x.ng' }, { id: 'm2', name: 'Bashir Danjuma', email: 'b@x.ng' }, { id: 'm3', name: 'Funke Alabi', email: 'f@x.ng' }], meta: {} })),
  );
}

beforeEach(() => { serve('populated'); access(true); });

describe('segment history', () => {
  it('lists the changes', async () => {
    show(<SegmentHistoryCard segmentId="s1" />);
    expect(await screen.findByText(w24cSegments.history.title)).toBeInTheDocument();
    expect((await screen.findAllByText(w24cSegments.history.join)).length).toBeGreaterThan(0);
  });
  it('shows the empty state', async () => {
    serve('empty');
    show(<SegmentHistoryCard segmentId="s1" />);
    expect(await screen.findByText(w24cSegments.history.empty)).toBeInTheDocument();
  });
});

describe('sequence enrolments and stats', () => {
  it('lists enrolments with a stop control', async () => {
    show(<SequenceEnrolments sequenceId="q1" stepCount={4} />);
    expect((await screen.findAllByRole('button', { name: w24cSequences.enrolments.stop })).length).toBeGreaterThan(0);
  });
  it('hides stop without permission', async () => {
    access(false);
    show(<SequenceEnrolments sequenceId="q1" stepCount={4} />);
    await screen.findByText(w24cSequences.enrolments.person);
    await waitFor(() => expect(screen.queryAllByRole('button', { name: w24cSequences.enrolments.stop })).toHaveLength(0));
  });
  it('shows the empty state', async () => {
    serve('empty');
    show(<SequenceEnrolments sequenceId="q1" stepCount={4} />);
    expect(await screen.findByText(w24cSequences.enrolments.empty)).toBeInTheDocument();
  });
  it('shows stats, and an empty stats state', async () => {
    const { unmount } = show(<SequenceStatsTab sequenceId="q1" />);
    expect(await screen.findByText(w24cSequences.stats.outcomes)).toBeInTheDocument();
    unmount();
    serve('empty');
    show(<SequenceStatsTab sequenceId="q1" />);
    expect(await screen.findByText(w24cSequences.stats.empty)).toBeInTheDocument();
  });
});

describe('marketing controls', () => {
  it('topic unsubscribes: populated and empty', async () => {
    const { unmount } = show(<TopicUnsubscribesCard />);
    expect(await screen.findByText(/Topic opt-outs/)).toBeInTheDocument();
    expect(screen.queryByText(w24cMarketing.topicUnsubscribes.empty)).not.toBeInTheDocument();
    unmount();
    serve('empty');
    show(<TopicUnsubscribesCard />);
    expect(await screen.findByText(w24cMarketing.topicUnsubscribes.empty)).toBeInTheDocument();
  });
  it('broadcast live card: cancel for a scheduled broadcast, nothing for a sent one', async () => {
    const { unmount } = show(<BroadcastLiveCard id="b1" status="scheduled" name="Eid promo" />);
    expect(await screen.findByRole('button', { name: w24cMarketing.broadcastLive.cancel })).toBeInTheDocument();
    unmount();
    const { container } = show(<BroadcastLiveCard id="b1" status="sent" name="Eid promo" />);
    expect(container).toBeEmptyDOMElement();
  });
  it('broadcast cancel is disabled without the send permission', async () => {
    access(false);
    show(<BroadcastLiveCard id="b1" status="scheduled" name="Eid promo" />);
    await screen.findByText(/sending now/i);
    await waitFor(() => expect(screen.getByRole('button', { name: w24cMarketing.broadcastLive.cancel })).toBeDisabled());
  });
  it('event close-out and attendance', async () => {
    const { unmount } = show(<><CloseOutEventButton eventId="e1" status="PUBLISHED" /><AttendanceCard eventId="e1" /></>);
    expect(await screen.findByRole('button', { name: w24cMarketing.closeOut.button })).toBeInTheDocument();
    expect(await screen.findByText(w24cMarketing.attendance.title)).toBeInTheDocument();
    unmount();
    serve('empty');
    show(<AttendanceCard eventId="e1" />);
    expect(await screen.findByText(w24cMarketing.attendance.empty)).toBeInTheDocument();
  });
  it('journey people: exit is offered, and the empty state shows', async () => {
    const { unmount } = show(<JourneyPeopleCard journeyId="j1" />);
    expect((await screen.findAllByRole('button', { name: w24cMarketing.journeyPeople.exit })).length).toBeGreaterThan(0);
    unmount();
    serve('empty');
    show(<JourneyPeopleCard journeyId="j1" />);
    expect(await screen.findByText(w24cMarketing.journeyPeople.empty)).toBeInTheDocument();
  });
  it('contact marketing card: score with recompute, disabled without permission', async () => {
    const { unmount } = show(<ContactMarketingCard personId="p1" />);
    expect(await screen.findByRole('button', { name: w24cMarketing.contactCard.recompute })).toBeInTheDocument();
    unmount();
    access(false);
    show(<ContactMarketingCard personId="p1" />);
    await screen.findByText(w24cMarketing.contactCard.title);
    await waitFor(() => expect(screen.getByRole('button', { name: w24cMarketing.contactCard.recompute })).toBeDisabled());
  });
  it('contact marketing card: empty state', async () => {
    serve('empty');
    show(<ContactMarketingCard personId="p1" />);
    expect(await screen.findByText(w24cMarketing.contactCard.noScore)).toBeInTheDocument();
  });
});

describe('consent', () => {
  it('manage sheet shows the channels, and an empty ledger for a lead', async () => {
    const { unmount } = show(<ConsentManageSheet subject={{ kind: 'person', id: 'p1' }} name="Chinedu Okonkwo" open onOpenChange={() => {}} />);
    expect(await screen.findByText(w24cConsent.manage.title)).toBeInTheDocument();
    expect((await screen.findAllByText(w24cConsent.channels.channel.EMAIL)).length).toBeGreaterThan(0);
    unmount();
    serve('empty');
    show(<LeadConsentCard leadId="l1" name="Lead" />);
    expect(await screen.findByText(w24cConsent.lead.empty)).toBeInTheDocument();
  });
  it('consent changes are refused without permission', async () => {
    access(false);
    show(<ConsentManageSheet subject={{ kind: 'person', id: 'p1' }} name="Chinedu Okonkwo" open onOpenChange={() => {}} />);
    await screen.findByText(w24cConsent.manage.title);
    await waitFor(() => expect(screen.queryByRole('button', { name: w24cConsent.channels.optOut })).not.toBeInTheDocument());
  });
  it('contact point lookup renders', async () => {
    show(<ContactPointCard />);
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
  });
});

describe('leads', () => {
  it('assign by rules reports the owner and the rule', async () => {
    show(<LeadAssignCard leadId="l1" />);
    const btn = await screen.findByRole('button', { name: w24cLeads.assign.run });
    await waitFor(() => expect(btn).toBeEnabled());
    await userEvent.click(btn);
    expect(await screen.findByRole('status')).toHaveTextContent(/Bashir Danjuma/);
  });
  it('assign is hidden without update permission', async () => {
    access(false);
    show(<LeadAssignCard leadId="l1" />);
    await screen.findByText(w24cLeads.assign.title);
    await waitFor(() => expect(screen.queryByRole('button', { name: w24cLeads.assign.run })).not.toBeInTheDocument());
  });
});

describe('sales', () => {
  it('deal splits: shows 100% allocated, and the empty state', async () => {
    const { unmount } = show(<DealSplitsCard opportunityId="o1" />);
    expect(await screen.findByText('100% allocated')).toBeInTheDocument();
    unmount();
    serve('empty');
    show(<DealSplitsCard opportunityId="o1" />);
    expect(await screen.findByText(w24cSales.splits.empty)).toBeInTheDocument();
  });
  it('deal splits: saving needs 100%, and editing is hidden without permission', async () => {
    const { unmount } = show(<DealSplitsCard opportunityId="o1" />);
    const first = (await screen.findAllByLabelText(w24cSales.splits.percent))[0]!;
    await userEvent.clear(first);
    await userEvent.type(first, '60');
    expect(await screen.findByText(w24cSales.splits.mustTotal)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w24cSales.splits.save })).toBeDisabled();
    unmount();
    access(false);
    show(<DealSplitsCard opportunityId="o1" />);
    await screen.findByText('100% allocated');
    await waitFor(() => expect(screen.queryByRole('button', { name: w24cSales.splits.add })).not.toBeInTheDocument());
  });
  it('household members: populated and empty', async () => {
    const { unmount } = show(<HouseholdMembersCard householdId="h1" />);
    expect(await screen.findByText('Ngozi Okonkwo')).toBeInTheDocument();
    expect(screen.getByText(w24cSales.household.primary)).toBeInTheDocument();
    unmount();
    serve('empty');
    show(<HouseholdMembersCard householdId="h1" />);
    expect(await screen.findByText(w24cSales.household.empty)).toBeInTheDocument();
  });
  it('bulk tags: apply is disabled until a tag is picked; empty state when there are no tags', async () => {
    const { unmount } = show(<BulkTagsDialog open onOpenChange={() => {}} object="lead" ids={['a', 'b']} onDone={() => {}} />);
    const apply = await screen.findByRole('button', { name: w24cSales.tags.apply });
    expect(apply).toBeDisabled();
    await userEvent.click(await screen.findByLabelText('VIP'));
    expect(apply).toBeEnabled();
    unmount();
    serve('empty');
    show(<BulkTagsDialog open onOpenChange={() => {}} object="lead" ids={['a']} onDone={() => {}} />);
    expect(await screen.findByText(w24cSales.tags.empty)).toBeInTheDocument();
  });
});

describe('partners', () => {
  const partners = [{ id: 'p1', name: 'Zenith Trade Partners' }];
  it('distribute: needs a company, email or phone, then reports the partner', async () => {
    show(<DistributeLeadSheet open onOpenChange={() => {}} partners={partners} />);
    const offer = await screen.findByRole('button', { name: w24cSales.distribute.offer });
    expect(offer).toBeDisabled();
    await userEvent.type(screen.getByLabelText(w24cSales.distribute.company), 'Dangote Foods');
    expect(offer).toBeEnabled();
    await userEvent.click(offer);
    expect(await screen.findByText('Offered to Zenith Trade Partners')).toBeInTheDocument();
  });
  it('distribute: reports when no partner fits', async () => {
    server.use(http.post('/api/v1/partners/leads/distribute', () => HttpResponse.json({ data: { id: 'o2', ruleId: null, partnerId: null, leadId: null, lead: {}, status: 'UNASSIGNED', attempt: 1, offeredAt: new Date().toISOString(), dueAt: null, rejectReason: null } })));
    show(<DistributeLeadSheet open onOpenChange={() => {}} partners={[]} />);
    await userEvent.type(await screen.findByLabelText(w24cSales.distribute.company), 'Dangote Foods');
    await userEvent.click(screen.getByRole('button', { name: w24cSales.distribute.offer }));
    expect(await screen.findByText(w24cSales.distribute.unassigned)).toBeInTheDocument();
  });
  it('MDF claim: a claim above the approved amount is refused', async () => {
    show(<MdfClaimForm id="m1" approved={{ amountMinor: '50000000', currencyCode: 'NGN' }} onDone={() => {}} />);
    await userEvent.type(await screen.findByLabelText(/Amount to claim/), '600000');
    expect(screen.getByText(w24cSales.claim.tooHigh)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w24cSales.claim.submit })).toBeDisabled();
  });
});

describe('translations', () => {
  const files = ['w24cConsent', 'w24cLeads', 'w24cMarketing', 'w24cSales', 'w24cSegments', 'w24cSequences'] as const;
  const flat = (o: unknown, p = ''): Record<string, string> => Object.entries(o as Record<string, unknown>).reduce((a, [k, v]) => (typeof v === 'object' && v ? { ...a, ...flat(v, `${p}${k}.`) } : { ...a, [`${p}${k}`]: String(v) }), {});
  const args = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().join(',');
  for (const f of files) {
    for (const loc of ['fr', 'pcm']) {
      it(`${f} in ${loc} has every English key with the same arguments`, async () => {
        const en = flat((await import(`../../../messages/en/${f}.json`)).default);
        const other = flat((await import(`../../../messages/${loc}/${f}.json`)).default);
        for (const [k, v] of Object.entries(en)) {
          expect(other[k], `${loc}/${f}:${k}`).toBeDefined();
          expect(args(other[k]!), `${loc}/${f}:${k}`).toBe(args(v));
        }
      });
    }
  }
});

void within;
