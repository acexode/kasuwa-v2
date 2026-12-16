'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Banner, Card, Skeleton, Tag } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { fmtPct, useOverview, type Overview, type Tally } from './reports-api';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded border border-border p-2">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="text-md font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-fg-muted">{hint}</dd>}
    </div>
  );
}

/** Horizontal bars: the label, a width proportional to the largest value, and the count. */
export function Bars({ rows, empty }: { rows: { label: string; value: number; sub?: string }[]; empty: string }) {
  if (!rows.length) return <p className="m-0 text-sm text-fg-muted">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-2 text-sm">
          <span className="truncate" title={r.label}>{r.label}</span>
          <span className="h-2 rounded bg-surface-muted" aria-hidden><span className="block h-2 rounded bg-jade" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></span>
          <span className="tabular-nums">{r.value}{r.sub ? <span className="ml-1 text-xs text-fg-muted">{r.sub}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

const tallyRows = (t: Tally[]) => t.map((x) => ({ label: x.key, value: x.count }));

export function ReportBody({ o }: { o: Overview }) {
  const t = useTranslations('campaignReports');
  const m = o.metrics;
  return (
    <>
      <Banner tone="info" title={t('honestTitle')}>{o.notes.join(' ')}</Banner>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label={t('sent')} value={String(m.sent)} />
        <Stat label={t('delivered')} value={fmtPct(m.rates.deliveredPct)} />
        <Stat label={t('opens')} value={fmtPct(m.rates.openPct)} hint={t('opensExApple', { pct: fmtPct(m.rates.openPctExcludingApple) })} />
        <Stat label={t('clickers')} value={fmtPct(m.rates.clickPct)} hint={t('ctor', { pct: fmtPct(m.rates.clickToOpenPct) })} />
        <Stat label={t('bounced')} value={`${m.bounced} (${fmtPct(m.rates.bouncePct)})`} />
        <Stat label={t('unsubscribed')} value={`${m.unsubscribed} (${fmtPct(m.rates.unsubscribePct)})`} />
      </dl>
      <p className="m-0 text-sm text-fg-muted">{t('filtered', { bots: m.botOpens, scanners: m.scannerClicks, apple: m.appleMailOpens })}</p>

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('linksTitle')}</h2>
        {o.links.links.length === 0 ? <p className="m-0 text-sm text-fg-muted">{t('noLinks')}</p> : (
          <table className="w-full text-sm">
            <caption className="sr-only">{t('linksTitle')}</caption>
            <thead><tr className="text-left text-xs text-fg-muted"><th className="p-1">#</th><th className="p-1">{t('link')}</th><th className="p-1 text-right">{t('clicks')}</th><th className="p-1 text-right">{t('clickersCol')}</th><th className="p-1 text-right">{t('rate')}</th></tr></thead>
            <tbody>
              {o.links.links.map((l) => (
                <tr key={l.url} className="border-t border-border">
                  <td className="p-1">{l.position}</td><td className="max-w-80 truncate p-1" title={l.url}>{l.url}</td>
                  <td className="p-1 text-right tabular-nums">{l.clicks}</td><td className="p-1 text-right tabular-nums">{l.uniqueClickers}</td><td className="p-1 text-right tabular-nums">{fmtPct(l.clickRatePct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h3 className="text-sm font-semibold">{t('clickMap')}</h3>
        <p className="m-0 text-xs text-fg-muted">{t('clickMapHint')}</p>
        {/* Sandboxed with no permissions: the campaign HTML is the sender's own, but it is still never run in the app's origin. */}
        <iframe title={t('clickMap')} sandbox="" srcDoc={o.links.annotatedHtml} className="h-96 w-full rounded border border-border bg-white" />
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <h2 className="text-md font-semibold">{t('geoTitle')}</h2>
          {o.geography.locationAvailable ? <Bars rows={o.geography.countries.map((c) => ({ label: c.country, value: c.opens, sub: t('geoClickers', { n: c.clickers }) }))} empty={t('none')} /> : <p className="m-0 text-sm text-fg-muted">{t('geoUnavailable')}</p>}
          {o.geography.cities.length > 0 && <Bars rows={o.geography.cities.map((c) => ({ label: `${c.city}${c.country ? `, ${c.country}` : ''}`, value: c.opens }))} empty={t('none')} />}
          <p className="m-0 text-xs text-fg-muted">{t('geoExcluded', { n: o.geography.excludedProxyOpens, unknown: o.geography.unknownLocation })} {o.geography.notes[0]}</p>
        </Card>
        <Card className="flex flex-col gap-3">
          <h2 className="text-md font-semibold">{t('devicesTitle')}</h2>
          <h3 className="text-sm font-medium">{t('deviceType')}</h3><Bars rows={tallyRows(o.devices.deviceTypes)} empty={t('none')} />
          <h3 className="text-sm font-medium">{t('emailClient')}</h3><Bars rows={tallyRows(o.devices.emailClients)} empty={t('none')} />
          <h3 className="text-sm font-medium">{t('os')}</h3><Bars rows={tallyRows(o.devices.operatingSystems)} empty={t('none')} />
        </Card>
      </div>

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('reasonsTitle')}</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div><h3 className="text-sm font-medium">{t('bounced')} ({o.reasons.bounced})</h3><Bars rows={o.reasons.bounceReasons.map((r) => ({ label: r.reason, value: r.count }))} empty={t('none')} /></div>
          <div><h3 className="text-sm font-medium">{t('unsubscribed')} ({o.reasons.unsubscribed})</h3><Bars rows={o.reasons.unsubscribeReasons.map((r) => ({ label: r.reason, value: r.count }))} empty={t('none')} /></div>
          <div><h3 className="text-sm font-medium">{t('complained')} ({o.reasons.complained})</h3><Bars rows={o.reasons.complaintReasons.map((r) => ({ label: r.reason, value: r.count }))} empty={t('none')} /></div>
        </div>
        <p className="m-0 text-xs text-fg-muted">{o.reasons.notes[0]}</p>
      </Card>
    </>
  );
}

export function CampaignReportPage() {
  const t = useTranslations('campaignReports');
  const { tenant, id } = useParams<{ tenant: string; id: string }>();
  const q = useOverview(id);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      {q.isLoading && <Skeleton className="h-48" />}
      {q.isError && <Banner tone="danger" title={t('loadFailed')}>{t('loadFailedHint')}</Banner>}
      {q.data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{q.data.metrics.name}</h1>
            <Tag color={q.data.metrics.status === 'sent' ? 'green' : 'gray'}>{q.data.metrics.status}</Tag>
            <span className="text-sm text-fg-muted">{q.data.metrics.subject}</span>
            <Link className="ml-auto text-sm underline" href={`/${tenant}/campaign-reports`}>{t('allReports')}</Link>
          </div>
          <ReportBody o={q.data} />
        </>
      )}
    </div>
  );
}
