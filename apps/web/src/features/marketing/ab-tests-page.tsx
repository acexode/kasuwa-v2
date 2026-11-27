'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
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

function Results({ campaign }: { campaign: Campaign }) {
  const t = useTranslations('marketing');
  const test = useMk<Test | null>(`/marketing/campaigns/${campaign.id}/ab-test`);
  const start = useMkAction(() => api.post(`/marketing/campaigns/${campaign.id}/ab-test/start`), { success: t('ab.started') });
  const pick = useMkAction((variantId: string) => api.post(`/marketing/campaigns/${campaign.id}/ab-test/winner`, { variantId }), { success: t('ab.winnerPicked') });
  if (test.isLoading) return null;
  const d = test.data;
  if (!d) return null;
  const rate = (n: number, s: number) => (s ? `${Math.round((n / s) * 100)}%` : '-');
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-center gap-2"><strong>{campaign.name}</strong><Tag color={d.status === 'decided' ? 'green' : d.status === 'testing' ? 'blue' : 'gray'}>{t(`ab.status.${d.status}`)}</Tag><span className="text-sm text-fg-muted">{t('ab.summary', { percent: d.testPercent, hours: d.winnerAfterHours, metric: t(`ab.metric.${d.winnerMetric}`) })}</span></div>
      <table className="w-full text-left text-sm">
        <thead className="text-fg-muted"><tr><th>{t('ab.variant')}</th><th>{t('ab.subject')}</th><th>{t('ab.sent')}</th><th>{t('ab.opens')}</th><th>{t('ab.clicks')}</th><th /></tr></thead>
        <tbody>{d.variants.map((v) => (
          <tr key={v.id} className="border-t border-border">
            <td className="py-1">{v.label}{d.winnerVariantId === v.id && <Tag color="green" className="ml-1">{t('ab.winner')}</Tag>}</td><td>{v.subject}</td><td>{v.sent}</td><td>{rate(v.opened, v.sent)}</td><td>{rate(v.clicked, v.sent)}</td>
            <td>{d.status === 'testing' && <Button size="sm" onClick={() => pick.mutate(v.id)}>{t('ab.pick')}</Button>}</td>
          </tr>
        ))}</tbody>
      </table>
      {d.status === 'draft' && <div><Button variant="primary" onClick={() => start.mutate(undefined)}>{t('ab.start')}</Button></div>}
    </Card>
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
