'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { DButton, StatusChip } from '@/features/quotes/design';
import { MarketingFrame } from './chrome';
import { useMk, useMkAction } from './hooks';

type Campaign = { id: string; name: string; subject: string; status: string };
type Variant = { label: string; subject: string; bodyHtml: string; percent: number };
type Test = { status: 'draft' | 'testing' | 'decided'; testPercent: number; winnerMetric: 'open' | 'click'; winnerAfterHours: number; winnerVariantId: string | null; variants: (Variant & { id: string; sent: number; opened: number; clicked: number })[] };

/** Splits 100% as evenly as possible (the first variants get the remainder). */
export function evenSplit(n: number): number[] {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

type TestVariant = NonNullable<Test>['variants'][number];
const Z95 = 1.96;
/** Standard normal CDF (Abramowitz and Stegun 7.1.26), for the confidence the leader really is ahead. */
function normCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
/** Wilson interval for a rate: stable at small counts and near 0. */
function wilson(x: number, n: number): [number, number, number] {
  if (!n) return [0, 0, 0];
  const p = x / n;
  const d = 1 + (Z95 * Z95) / n;
  const c = (p + (Z95 * Z95) / (2 * n)) / d;
  const h = (Z95 * Math.sqrt((p * (1 - p)) / n + (Z95 * Z95) / (4 * n * n))) / d;
  return [p, Math.max(0, c - h), Math.min(1, c + h)];
}
const pctText = (v: number) => `${(Math.round(v * 1000) / 10).toFixed(1)}%`;

function Results({ campaign }: { campaign: Campaign }) {
  const t = useTranslations('marketing');
  const test = useMk<Test | null>(`/marketing/campaigns/${campaign.id}/ab-test`);
  const start = useMkAction(() => api.post(`/marketing/campaigns/${campaign.id}/ab-test/start`), { success: t('ab.started') });
  const pick = useMkAction((variantId: string) => api.post(`/marketing/campaigns/${campaign.id}/ab-test/winner`, { variantId }), { success: t('ab.winnerPicked') });
  if (test.isLoading) return null;
  const d = test.data;
  if (!d) return null;
  const metricOf = (v: TestVariant) => (d.winnerMetric === 'click' ? v.clicked : v.opened);
  const stats = d.variants.map((v) => ({ v, ci: wilson(metricOf(v), v.sent) }));
  const ranked = [...stats].sort((a, b) => b.ci[0] - a.ci[0]);
  const lead = ranked[0];
  const next = ranked[1];
  let confidence = 0;
  if (lead && next && lead.v.sent && next.v.sent) {
    const p1 = lead.ci[0];
    const p2 = next.ci[0];
    const pool = (metricOf(lead.v) + metricOf(next.v)) / (lead.v.sent + next.v.sent);
    const se = Math.sqrt(pool * (1 - pool) * (1 / lead.v.sent + 1 / next.v.sent));
    confidence = se > 0 ? normCdf((p1 - p2) / se) : 0;
  }
  const max = Math.max(0.01, ...stats.map((s) => s.ci[2])) * 1.1;
  const left = (x: number) => `${(x / max) * 100}%`;
  const rows: [string, (v: TestVariant) => string][] = [
    [t('ab.sent'), (v) => v.sent.toLocaleString()],
    [t('ab.opened'), (v) => v.opened.toLocaleString()],
    [t('ab.clicked'), (v) => v.clicked.toLocaleString()],
  ];
  const decided = d.status === 'decided';
  const hasData = !!lead && lead.v.sent > 0;
  return (
    <section className="flex flex-col gap-5 rounded-[14px] p-6 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-[16px] font-semibold">{campaign.name}</strong>
        <StatusChip tone={decided ? 'moss' : d.status === 'testing' ? 'sky' : 'stone'}>{t(`ab.status.${d.status}`)}</StatusChip>
        <span className="text-[13px] text-slate">{t('ab.summary', { percent: d.testPercent, hours: d.winnerAfterHours, metric: t(`ab.metric.${d.winnerMetric}`) })}</span>
      </div>
      {hasData && (
        <div className="rounded-r-[12px] px-5 py-4 shadow-[inset_2px_0_0_var(--k-jade),inset_0_0_0_1px_var(--k-ring)]">
          <h3 className="m-0 text-[24px] font-semibold tracking-[-0.02em]">{t('ab.verdict', { label: lead.v.label, pct: Math.round(confidence * 100) })}</h3>
          <p className="m-0 mt-1 text-[15px] leading-normal text-slate-strong">{t('ab.verdictBody', { label: lead.v.label, rate: pctText(lead.ci[0]), other: next?.v.label ?? '', otherRate: pctText(next?.ci[0] ?? 0) })}</p>
        </div>
      )}
      {hasData && (
        <div>
          <div className="pb-2 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('ab.rangeHead', { metric: t(`ab.metric.${d.winnerMetric}`) }).toUpperCase()}</div>
          {stats.map((s) => (
            <div key={s.v.id} className="grid h-12 grid-cols-[170px_minmax(0,1fr)_70px] items-center gap-4 max-sm:grid-cols-[90px_minmax(0,1fr)_56px]">
              <span className="text-[15px] font-medium">{s.v.label}{d.winnerVariantId === s.v.id && <span className="ml-1.5 text-[12px] font-semibold text-jade-text">{t('ab.winner')}</span>}</span>
              <span className="relative h-1 rounded-[2px] bg-divider">
                <span className="absolute top-0 h-1 rounded-[2px] bg-chart-1/50" style={{ left: left(s.ci[1]), width: `calc(${left(s.ci[2])} - ${left(s.ci[1])})` }} />
                <span className="absolute -top-1 size-3 -translate-x-1/2 rounded-full bg-chart-1 shadow-[0_0_0_2px_var(--k-surface)]" style={{ left: left(s.ci[0]) }} />
              </span>
              <span className="text-right text-[16px] font-semibold tabular-nums">{pctText(s.ci[0])}</span>
            </div>
          ))}
        </div>
      )}
      <div role="table" className="overflow-x-auto rounded-[10px] shadow-[inset_0_0_0_1px_var(--k-ring)]">
        <div role="row" className="grid bg-surface-sunken" style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${d.variants.length}, 140px)` }}>
          <span className="h-9" />
          {d.variants.map((v) => <span key={v.id} className="flex h-9 items-center justify-end px-3 text-[12px] font-medium tracking-[0.06em] whitespace-nowrap text-slate">{`${v.label} · ${v.subject}`.toUpperCase().slice(0, 22)}</span>)}
        </div>
        {rows.map(([label, fn]) => (
          <div key={label} role="row" className="grid border-t border-divider" style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${d.variants.length}, 140px)` }}>
            <span className="flex h-[35px] items-center px-3 text-[14px]">{label}</span>
            {d.variants.map((v) => <span key={v.id} className={`flex h-[35px] items-center justify-end px-3 text-[14px] tabular-nums ${d.winnerVariantId === v.id ? 'font-semibold' : ''}`}>{fn(v)}</span>)}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {d.status === 'draft' && <DButton variant="primary" onClick={() => start.mutate(undefined)}>{t('ab.start')}</DButton>}
        {d.status === 'testing' && d.variants.map((v) => <DButton key={v.id} variant={lead?.v.id === v.id ? 'primary' : 'secondary'} onClick={() => pick.mutate(v.id)}>{t('ab.sendWinner', { label: v.label })}</DButton>)}
      </div>
    </section>
  );
}

export function AbTestsPage() {
  const t = useTranslations('marketing');
  const campaigns = useMk<Campaign[]>('/campaigns');
  const [campaignId, setCampaignId] = useState<string | undefined>();
  const [variants, setVariants] = useState<Variant[]>([{ label: 'A', subject: '', bodyHtml: '', percent: 50 }, { label: 'B', subject: '', bodyHtml: '', percent: 50 }]);
  const [testPercent, setTestPercent] = useState(20);
  const [metric, setMetric] = useState<'open' | 'click'>('open');
  const [hours, setHours] = useState(4);
  const drafts = (campaigns.data ?? []).filter((c) => c.status === 'draft');
  const total = variants.reduce((s, v) => s + v.percent, 0);
  const save = useMkAction(() => api.put(`/marketing/campaigns/${campaignId}/ab-test`, { variants, testPercent, winnerMetric: metric, winnerAfterHours: hours }), { success: t('ab.saved') });
  const setV = (i: number, v: Variant) => setVariants(variants.map((x, j) => (j === i ? v : x)));
  const resize = (n: number) => { const split = evenSplit(n); setVariants(Array.from({ length: n }, (_, i) => ({ ...(variants[i] ?? { label: String.fromCharCode(65 + i), subject: '', bodyHtml: '' }), percent: split[i]! }))); };

  return (
    <MarketingFrame title={t('ab.title')} section="ab-tests">
      <p className="text-sm text-fg-muted">{t('ab.intro')}</p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('ab.setup')}</h2>
        <Field label={t('ab.campaign')} hint={t('ab.campaignHint')}>{(id) => <Select id={id} value={campaignId} placeholder={t('ab.pickCampaign')} onValueChange={setCampaignId} options={drafts.map((c) => ({ value: c.id, label: c.name }))} />}</Field>
        {variants.map((v, i) => (
          <div key={i} className="grid gap-2 rounded border border-border p-3 sm:grid-cols-4">
            <Field label={t('ab.variant')}>{(id) => <Input id={id} value={v.label} onChange={(e) => setV(i, { ...v, label: e.target.value })} />}</Field>
            <Field className="sm:col-span-2" label={t('ab.subject')}>{(id) => <Input id={id} value={v.subject} onChange={(e) => setV(i, { ...v, subject: e.target.value })} />}</Field>
            <Field label={t('ab.share')}>{(id) => <Input id={id} type="number" min={1} max={100} value={v.percent} onChange={(e) => setV(i, { ...v, percent: Number(e.target.value) })} />}</Field>
            <Field className="sm:col-span-4" label={t('ab.body')}>{(id) => <Textarea id={id} rows={3} value={v.bodyHtml} onChange={(e) => setV(i, { ...v, bodyHtml: e.target.value })} />}</Field>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {variants.length < 5 && <Button size="sm" onClick={() => resize(variants.length + 1)}>{t('ab.addVariant')}</Button>}
          {variants.length > 2 && <Button size="sm" variant="ghost" onClick={() => resize(variants.length - 1)}>{t('ab.removeVariant')}</Button>}
        </div>
        {total !== 100 && <Banner tone="warning">{t('ab.mustSum', { total })}</Banner>}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('ab.testPercent')} hint={t('ab.testPercentHint')}>{(id) => <Input id={id} type="number" min={1} max={100} value={testPercent} onChange={(e) => setTestPercent(Number(e.target.value))} />}</Field>
          <Field label={t('ab.winnerMetric')}>{(id) => <Select id={id} value={metric} onValueChange={(m) => setMetric(m as typeof metric)} options={[{ value: 'open', label: t('ab.metric.open') }, { value: 'click', label: t('ab.metric.click') }]} />}</Field>
          <Field label={t('ab.afterHours')}>{(id) => <Input id={id} type="number" min={1} max={168} value={hours} onChange={(e) => setHours(Number(e.target.value))} />}</Field>
        </div>
        <div><Button variant="primary" disabled={!campaignId || total !== 100 || variants.some((v) => !v.subject || !v.bodyHtml)} onClick={() => save.mutate(undefined)}>{t('ab.save')}</Button></div>
      </Card>
      {campaigns.data?.map((c) => <Results key={c.id} campaign={c} />)}
    </MarketingFrame>
  );
}
