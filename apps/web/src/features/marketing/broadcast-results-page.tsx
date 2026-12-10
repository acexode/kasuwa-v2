'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from './marketing-nav';
import { useMk, useMkAction } from './hooks';
import { eyebrow } from '@/features/relay/detail-ui';
import { Crumbs, Initials, RelayPage, RelayTabs, relBtn } from '@/features/relay/relay-ui';
import { BroadcastLiveCard } from './broadcast-live-card';

type Results = {
  id: string; name: string; channel: 'whatsapp' | 'sms' | 'email'; status: string; scheduledAt: string | null; completedAt: string | null; templateName: string | null; segmentName: string | null;
  funnel: { recipients: number; sent: number; delivered: number; read: number; clicked?: number; replied: number; optedOut: number; failed: number; skipped: number };
  cost: { chargedMinor: string | null; unitMinor: number | null; currencyCode: string };
  notDelivered: { reason: string | null; status: string; n: number }[];
  latestReplies: { id: string; body: string | null; at: string; name: string | null }[];
};

const side = 'flex min-w-0 flex-col gap-2 rounded-card bg-surface px-[18px] py-4 shadow-[0_0_0_1px_var(--k-ring)]';

export function BroadcastResultsPage({ id }: { id: string }) {
  const t = useTranslations('mktA.results');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const q = useMk<Results>(`/marketing/broadcasts/${id}/results`);
  const [tab, setTab] = useState('results');
  const dup = useMkAction(async () => {
    const d = (await api.get<{ data: { name: string; channel: string; segmentId: string | null; eventAudience?: unknown; template: unknown } }>(`/marketing/broadcasts/${id}`)).data;
    return api.post<{ data: { id: string } }>('/marketing/broadcasts', { name: t('copyName', { name: d.name }), channel: d.channel, segmentId: d.segmentId, eventAudience: d.eventAudience ?? null, template: d.template });
  }, { onDone: (r) => router.push(`/${tenant}/marketing/broadcasts/${r.data.id}`) });
  const r = q.data;
  if (!r) return <RelayPage><MarketingNav current="broadcasts" /><Skeleton className="h-64" /></RelayPage>;
  const fu = r.funnel;
  const n = (x: number) => f.number(x);
  const pct = (x: number, d: number) => (d > 0 ? `${Math.round((x / d) * 1000) / 10}%` : '—');
  const email = r.channel === 'email';
  const stages: { key: string; n: number; of: number; ofKey: 'sent' | 'delivered'; bar: string; crit?: boolean }[] = [
    { key: 'sent', n: fu.sent, of: fu.recipients, ofKey: 'sent', bar: 'bg-slate-strong' },
    { key: 'delivered', n: fu.delivered, of: fu.sent, ofKey: 'sent', bar: 'bg-slate-strong' },
    // Email has no read receipts: the label says what we know, that the link was opened.
    { key: email ? 'opened' : 'read', n: fu.read, of: fu.delivered, ofKey: 'delivered', bar: 'bg-slate-strong' },
    ...(email ? [{ key: 'clicked', n: fu.clicked ?? 0, of: fu.delivered, ofKey: 'delivered' as const, bar: 'bg-slate-strong' }] : []),
    { key: 'replied', n: fu.replied, of: fu.delivered, ofKey: 'delivered', bar: 'bg-slate-strong' },
    { key: 'optedOut', n: fu.optedOut, of: fu.delivered, ofKey: 'delivered', bar: 'bg-status-critical', crit: true },
  ];
  const when = r.scheduledAt ?? r.completedAt;
  const notDelivered = r.notDelivered.reduce((a, x) => a + x.n, 0);
  const reasonLabel = (x: { reason: string | null; status: string }) => t(`reason.${x.reason ?? x.status}`);
  const exportCsv = () => {
    const rows = [[t('csv.stage'), t('csv.count')], ...stages.map((s) => [t(`stage.${s.key}`), String(s.n)])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map((x) => x.map((c) => `"${c}"`).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = `${r.name}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <RelayPage>
      <MarketingNav current="broadcasts" />
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/broadcasts` }, { label: t('crumb.broadcasts'), href: `/${tenant}/marketing/broadcasts` }, r.name]} />
          <span className={eyebrow + ' !font-semibold !text-champagne-text'}>{t('eyebrow')}</span>
          <h1 className="m-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em]">{r.name}</h1>
          <span className="text-md text-slate">{t('sub', { when: when ? f.dateTime(when) : '—', channel: r.channel === 'whatsapp' ? 'WhatsApp' : r.channel === 'email' ? t('emailLabel') : 'SMS', template: r.templateName ?? t(email ? 'emailText' : 'smsText') })}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={relBtn} onClick={exportCsv}>{t('export')}</button>
          <button type="button" className={relBtn} disabled={dup.isPending} onClick={() => dup.mutate(undefined)}>{t('duplicate')}</button>
        </div>
      </div>
      <RelayTabs label={t('tabs.label')} value={tab} onChange={setTab} tabs={[{ key: 'results', label: t('tabs.results') }, { key: 'recipients', label: t('tabs.recipients'), count: n(fu.recipients) }, { key: 'replies', label: t('tabs.replies'), count: n(fu.replied) }]} />
      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6 max-lg:grid-cols-1">
        {tab === 'results' && (
          <div className="flex min-w-0 flex-col gap-5">
            <section aria-label={t('funnel')}>
              <div className="flex items-baseline justify-between pb-1"><span className={eyebrow + ' !font-semibold'}>{t('funnel')}</span><span className="text-[12px] text-slate">{t('scaled')}</span></div>
              {stages.map((s) => (
                <div key={s.key} className="grid h-[47px] grid-cols-[180px_minmax(0,1fr)_64px_130px] items-center gap-4 border-b border-divider max-sm:grid-cols-[110px_minmax(0,1fr)_56px]">
                  <span className={s.crit && s.n > 0 ? 'text-[15px] font-medium text-status-critical-text' : 'text-[15px] font-medium'}>{t(`stage.${s.key}`)}</span>
                  <span aria-hidden className="block h-2 rounded-[1px] bg-divider"><span className={`block h-full rounded-[1px] ${s.bar}`} style={{ width: `${fu.sent ? Math.min(100, Math.max(s.n > 0 ? 1.5 : 0, (s.n / fu.sent) * 100)) : 0}%` }} /></span>
                  <span className="text-right text-[15px] font-semibold tabular-nums">{n(s.n)}</span>
                  <span className="text-[13px] text-slate tabular-nums max-sm:hidden">{s.key === 'sent' ? '' : t('ofPrev', { pct: pct(s.n, s.of), of: t(`of.${s.ofKey}`) })}</span>
                </div>
              ))}
            </section>
            <section aria-label={t('latest')}>
              <div className="flex items-baseline justify-between pb-1"><span className={eyebrow + ' !font-semibold'}>{t('latest')}</span><Link href={`/${tenant}/inbox`} className="text-[13px] font-semibold text-jade-link no-underline hover:underline">{t('openAll', { n: n(fu.replied) })}</Link></div>
              {r.latestReplies.length === 0 ? <p className="m-0 py-3 text-[14px] text-slate">{t('noReplies')}</p> : r.latestReplies.slice(0, 5).map((x) => (
                <div key={x.id} className="flex items-start gap-3 border-b border-divider py-3">
                  <Initials name={x.name ?? '?'} />
                  <div className="flex min-w-0 flex-1 flex-col"><span className="text-[14px] font-semibold">{x.name ?? t('unknown')}</span><span className="text-[14px]">{x.body}</span></div>
                  <span className="text-[13px] text-slate tabular-nums">{f.dateTime(x.at)}</span>
                </div>
              ))}
            </section>
          </div>
        )}
        {tab === 'recipients' && (
          <section className="flex min-w-0 flex-col" aria-label={t('tabs.recipients')}>
            {[['recipients', fu.recipients], ['sent', fu.sent], ['skipped', fu.skipped], ['failed', fu.failed]].map(([k, v]) => <div key={k as string} className="flex justify-between border-b border-divider py-3 text-[15px]"><span>{t(`recip.${k}`)}</span><span className="font-semibold tabular-nums">{n(v as number)}</span></div>)}
          </section>
        )}
        {tab === 'replies' && (
          <section className="flex min-w-0 flex-col" aria-label={t('tabs.replies')}>
            {r.latestReplies.length === 0 ? <p className="m-0 py-3 text-[14px] text-slate">{t('noReplies')}</p> : r.latestReplies.map((x) => <div key={x.id} className="flex items-start gap-3 border-b border-divider py-3"><Initials name={x.name ?? '?'} /><div className="flex min-w-0 flex-1 flex-col"><span className="text-[14px] font-semibold">{x.name ?? t('unknown')}</span><span className="text-[14px]">{x.body}</span></div><span className="text-[13px] text-slate tabular-nums">{f.dateTime(x.at)}</span></div>)}
          </section>
        )}
        <div className="flex flex-col gap-4">
          <BroadcastLiveCard id={id} status={r.status} name={r.name} />
          {!email && <section className={side}>
            <span className={eyebrow + ' !font-semibold'}>{t('cost.title')}</span>
            <div className="flex justify-between gap-3 text-[14px]"><span>{t('cost.charged')}</span><span className="flex flex-col items-end"><b className="font-semibold tabular-nums">{r.cost.chargedMinor === null ? '—' : f.money({ amountMinor: r.cost.chargedMinor, currencyCode: r.cost.currencyCode })}</b><span className="text-[12px] text-slate tabular-nums">{r.cost.unitMinor !== null && t('cost.each', { n: n(fu.delivered), unit: f.money({ amountMinor: String(Math.round(r.cost.unitMinor)), currencyCode: r.cost.currencyCode }) })}</span></span></div>
            {r.cost.chargedMinor !== null && fu.replied > 0 && <div className="flex justify-between border-t border-divider pt-2 text-[14px]"><span>{t('cost.perReply')}</span><b className="font-semibold tabular-nums">{f.money({ amountMinor: String(Math.round(Number(r.cost.chargedMinor) / fu.replied)), currencyCode: r.cost.currencyCode })}</b></div>}
            <p className="m-0 text-[12px] text-slate">{t('cost.note')}</p>
          </section>}
          <section className={side}>
            <span className={eyebrow + ' !font-semibold'}>{t('notDelivered', { n: n(notDelivered) }).toUpperCase()}</span>
            {r.notDelivered.length === 0 ? <p className="m-0 text-[14px] text-slate">{t('allDelivered')}</p> : r.notDelivered.map((x) => <div key={`${x.status}${x.reason}`} className="flex justify-between gap-3 border-b border-divider py-1.5 text-[14px] last:border-b-0"><span>{reasonLabel(x)}</span><b className="font-semibold tabular-nums">{n(x.n)}</b></div>)}
          </section>
          <section className={side}>
            <span className={eyebrow + ' !font-semibold'}>{t('optOuts', { n: n(fu.optedOut) }).toUpperCase()}</span>
            <p className="m-0 text-[14px] leading-normal text-slate-strong">{t('optOutBody')}</p>
          </section>
        </div>
      </div>
    </RelayPage>
  );
}
