'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Skeleton } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useCampaignList, useComparison, useContactHistory, fmtPct, type ContactHistory } from './reports-api';

export function ReportsIndex() {
  const t = useTranslations('campaignReports');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const list = useCampaignList();
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 6 ? [...p, id] : p));
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-col gap-2">
        {list.isLoading ? <Skeleton className="h-24" /> : (list.data ?? []).filter((c) => c.status !== 'draft').map((c) => (
          <div key={c.id} className="flex items-center gap-3 border-b border-border py-1 last:border-b-0">
            <input type="checkbox" aria-label={t('pickToCompare', { name: c.name })} checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
            <Link href={`/${tenant}/campaign-reports/${c.id}`} className="font-medium underline">{c.name}</Link>
            <span className="truncate text-sm text-fg-muted">{c.subject}</span>
          </div>
        ))}
        {list.data && list.data.every((c) => c.status === 'draft') && <p className="m-0 text-sm text-fg-muted">{t('noSent')}</p>}
        <div><Button variant="primary" disabled={picked.length < 2} onClick={() => router.push(`/${tenant}/campaign-reports/compare?ids=${picked.join(',')}`)}>{t('compareSelected', { count: picked.length })}</Button></div>
      </Card>
      <Link href={`/${tenant}/campaign-reports/contact`} className="text-sm underline">{t('contactLookup')}</Link>
    </div>
  );
}

const METRICS: { key: keyof import('./reports-api').Rates; label: string; best?: string }[] = [
  { key: 'deliveredPct', label: 'delivered' }, { key: 'openPct', label: 'opens' }, { key: 'openPctExcludingApple', label: 'opensExApple2', best: 'openPct' },
  { key: 'clickPct', label: 'clickers', best: 'clickPct' }, { key: 'clickToOpenPct', label: 'ctorLabel', best: 'clickToOpenPct' },
  { key: 'bouncePct', label: 'bounced', best: 'bouncePct' }, { key: 'unsubscribePct', label: 'unsubscribed', best: 'unsubscribePct' }, { key: 'complaintPct', label: 'complained' },
];

export function ComparePage() {
  const t = useTranslations('campaignReports');
  const ids = (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('ids') ?? '').split(',').filter(Boolean);
  const q = useComparison(ids);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('compareTitle')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('compareTitle')}</h1>
      {ids.length < 2 && <Banner tone="warning" title={t('pickTwo')} />}
      {q.isLoading && ids.length >= 2 && <Skeleton className="h-40" />}
      {q.isError && <Banner tone="danger" title={t('loadFailed')}>{t('loadFailedHint')}</Banner>}
      {q.data && (
        <Card className="overflow-auto">
          <table className="w-full text-sm">
            <thead><tr><th className="p-2 text-left" /> {q.data.campaigns.map((c) => <th key={c.campaignId} className="p-2 text-right"><Link className="underline" href={`../campaign-reports/${c.campaignId}`}>{c.name}</Link></th>)}</tr></thead>
            <tbody>
              <tr className="border-t border-border"><th className="p-2 text-left font-medium">{t('sent')}</th>{q.data.campaigns.map((c) => <td key={c.campaignId} className="p-2 text-right tabular-nums">{c.sent}</td>)}</tr>
              {METRICS.map((mt) => (
                <tr key={mt.key} className="border-t border-border">
                  <th className="p-2 text-left font-medium">{t(mt.label)}</th>
                  {q.data.campaigns.map((c) => {
                    const isBest = !!mt.best && q.data.best[mt.best] === c.campaignId;
                    return <td key={c.campaignId} className={`p-2 text-right tabular-nums ${isBest ? 'font-semibold text-jade-text' : ''}`}>{fmtPct(c.rates[mt.key])}{isBest ? ` ${t('best')}` : ''}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mb-0 mt-3 text-xs text-fg-muted">{q.data.notes.join(' ')}</p>
        </Card>
      )}
    </div>
  );
}

function History({ h }: { h: ContactHistory }) {
  const t = useTranslations('campaignReports');
  return (
    <div className="flex flex-col gap-3">
      {h.suppression && <Banner tone="warning" title={t('suppressed', { reason: h.suppression.reason })}>{h.suppression.source ? t('suppressedSource', { source: h.suppression.source }) : null}</Banner>}
      {h.summary && <p className="m-0 text-sm">{t('contactSummary', { sent: h.summary.sent, opened: h.summary.opened, clicked: h.summary.clicked, opened90: h.summary.openedLast90Days, clicked90: h.summary.clickedLast90Days })}</p>}
      {h.campaigns.length === 0 && <p className="m-0 text-sm text-fg-muted">{t('noHistory')}</p>}
      {h.campaigns.map((c) => (
        <Card key={c.campaignId} className="flex flex-col gap-1">
          <div className="flex gap-2"><strong>{c.name}</strong><span className="text-sm text-fg-muted">{c.subject}</span><span className="ml-auto text-xs text-fg-muted">{c.sentAt?.slice(0, 10)}</span></div>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm">
            {c.events.map((e, i) => <li key={i} className={e.bot ? 'text-fg-muted' : ''}>{t(`event.${e.kind}`)}{e.url ? `: ${e.url}` : ''} <span className="text-xs text-fg-muted">{e.at.slice(0, 16).replace('T', ' ')}{e.country ? ` · ${e.country}` : ''} · {e.device}{e.bot ? ` · ${t('botEvent')}` : ''}</span></li>)}
            {c.events.length === 0 && <li className="text-fg-muted">{t('noEvents')}</li>}
          </ul>
        </Card>
      ))}
    </div>
  );
}

export function ContactHistoryPage() {
  const t = useTranslations('campaignReports');
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState('');
  const q = useContactHistory(submitted);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('contactTitle')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('contactTitle')}</h1>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); setSubmitted(email.trim()); }}>
        <Field label={t('emailAddress')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" disabled={!email.includes('@')}>{t('lookup')}</Button>
      </form>
      {q.isLoading && submitted && <Skeleton className="h-24" />}
      {q.data && <History h={q.data} />}
    </div>
  );
}
