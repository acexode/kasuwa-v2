'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingFrame } from './chrome';
import { useMk, useMkAction, useRecords, type IntegrationStatus } from './hooks';

type Broadcast = { id: string; name: string; channel: 'whatsapp' | 'sms'; status: string; recipients: number; sent: number; skipped: number; failed: number; scheduledAt: string | null };
type Estimate = { recipients: number; excluded: Record<string, number>; messageParts: number; currencyCode: string; totalMinor: string; breakdown: { callingCode: string; recipients: number; subtotalMinor: string }[]; fxMissing: boolean; approximate: boolean };

function Keywords() {
  const t = useTranslations('marketing');
  const k = useMk<{ custom: string[]; all: string[] }>('/marketing/optouts/keywords');
  const [word, setWord] = useState('');
  const add = useMkAction(() => api.post('/marketing/optouts/keywords', { keyword: word }), { onDone: () => setWord('') });
  const del = useMkAction((w: string) => api.delete(`/marketing/optouts/keywords/${encodeURIComponent(w)}`));
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('broadcasts.keywords')}</h2>
      <p className="text-sm text-fg-muted">{t('broadcasts.keywordsHint')}</p>
      <ul className="flex flex-wrap gap-1">{k.data?.all.map((w) => <li key={w}>{k.data!.custom.includes(w) ? <Tag onRemove={() => del.mutate(w)} removeLabel={t('broadcasts.removeKeyword')}>{w}</Tag> : <Tag color="gray">{w}</Tag>}</li>)}</ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (word.trim().length > 1) add.mutate(undefined); }}>
        <Input aria-label={t('broadcasts.newKeyword')} placeholder={t('broadcasts.newKeyword')} value={word} onChange={(e) => setWord(e.target.value)} />
        <Button type="submit">{t('broadcasts.addKeyword')}</Button>
      </form>
    </Card>
  );
}

export function BroadcastsPage() {
  const t = useTranslations('marketing');
  const f = useFormat();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const segments = useRecords<{ name: string; objectType: string; contactableCount: number }>('segment');
  const list = useMk<Broadcast[]>('/marketing/broadcasts');
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('whatsapp');
  const [segmentId, setSegmentId] = useState<string | undefined>();
  const [template, setTemplate] = useState('');
  const [params, setParams] = useState('');
  const [body, setBody] = useState('');
  const [est, setEst] = useState<{ id: string; e: Estimate } | null>(null);
  const [at, setAt] = useState('');

  const create = useMkAction(async () => {
    const r = await api.post<{ data: { id: string } }>('/marketing/broadcasts', { name, channel, segmentId, template: { name: template || undefined, params: params.split(',').map((p) => p.trim()).filter(Boolean), body: body || undefined } });
    return { id: r.data.id, e: (await api.get<{ data: Estimate }>(`/marketing/broadcasts/${r.data.id}/estimate`)).data };
  }, { onDone: (r) => setEst(r) });
  const start = useMkAction((id: string) => api.post(`/marketing/broadcasts/${id}/start`, at ? { at: new Date(at).toISOString() } : {}), { success: t('broadcasts.started'), onDone: () => { setEst(null); setName(''); } });
  const cancel = useMkAction((id: string) => api.post(`/marketing/broadcasts/${id}/cancel`));
  const canStart = status.data?.channelsConfigured !== false;

  return (
    <MarketingFrame title={t('broadcasts.title')} section="broadcasts">
      <p className="text-sm text-fg-muted">{t('broadcasts.intro')}</p>
      {status.data && !status.data.channelsConfigured && <Banner tone="warning" title={t('broadcasts.channelsOff.title')}>{t('broadcasts.channelsOff.body')}</Banner>}
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('broadcasts.new')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('broadcasts.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={t('broadcasts.channel')}>{(id) => <Select id={id} value={channel} onValueChange={(c) => setChannel(c as typeof channel)} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS' }]} />}</Field>
          <Field label={t('broadcasts.audience')}>{(id) => <Select id={id} value={segmentId} placeholder={t('broadcasts.pickSegment')} onValueChange={setSegmentId} options={(segments.data ?? []).filter((s) => s.objectType === 'person').map((s) => ({ value: s.id, label: `${s.name} (${s.contactableCount})` }))} />}</Field>
        </div>
        {channel === 'whatsapp' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('broadcasts.template')} hint={t('broadcasts.templateHint')}>{(id) => <Input id={id} value={template} onChange={(e) => setTemplate(e.target.value)} />}</Field>
            <Field label={t('broadcasts.params')} hint={t('mergeHint')}>{(id) => <Input id={id} value={params} onChange={(e) => setParams(e.target.value)} />}</Field>
          </div>
        ) : (
          <Field label={t('broadcasts.smsBody')} hint={t('broadcasts.smsHint', { count: body.length })}>{(id) => <Textarea id={id} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        )}
        <div><Button variant="primary" disabled={!name.trim() || !segmentId || (channel === 'whatsapp' ? !template : !body)} onClick={() => create.mutate(undefined)}>{t('broadcasts.estimate')}</Button></div>
        {est && (
          <Card className="flex flex-col gap-2 bg-bg-subtle">
            <h3 className="font-medium">{t('broadcasts.estimateTitle')}</h3>
            <p>{t('broadcasts.recipients', { count: est.e.recipients })} · {t('broadcasts.cost', { amount: f.money({ amountMinor: est.e.totalMinor, currencyCode: est.e.currencyCode }) })}</p>
            {est.e.fxMissing && <p className="text-sm text-fg-muted">{t('broadcasts.fxMissing')}</p>}
            {Object.keys(est.e.excluded).length > 0 && <p className="text-sm text-fg-muted">{t('broadcasts.excluded')}: {Object.entries(est.e.excluded).map(([k, n]) => `${t(`broadcasts.reason.${k}`)} ${n}`).join(', ')}</p>}
            <Field label={t('broadcasts.sendAt')} hint={t('broadcasts.sendAtHint')}>{(id) => <Input id={id} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="w-64" />}</Field>
            <div className="flex gap-2"><Button variant="primary" disabled={!canStart || est.e.recipients === 0} onClick={() => start.mutate(est.id)}>{at ? t('broadcasts.schedule') : t('broadcasts.sendNow')}</Button><Button variant="ghost" onClick={() => setEst(null)}>{t('broadcasts.discard')}</Button></div>
          </Card>
        )}
      </Card>

      {list.isLoading ? <Skeleton className="h-16" /> : list.data?.map((b) => (
        <Card key={b.id} className="flex flex-wrap items-center gap-2">
          <strong>{b.name}</strong><Tag color={b.channel === 'whatsapp' ? 'green' : 'blue'}>{b.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}</Tag><Tag color={b.status === 'sent' ? 'green' : b.status === 'cancelled' ? 'red' : 'gray'}>{t(`broadcasts.status.${b.status}`)}</Tag>
          <span className="text-sm text-fg-muted">{t('broadcasts.progress', { sent: b.sent, total: b.recipients, skipped: b.skipped, failed: b.failed })}</span>
          {(b.status === 'scheduled' || b.status === 'sending') && <Button size="sm" variant="danger" className="ml-auto" onClick={() => cancel.mutate(b.id)}>{t('broadcasts.cancel')}</Button>}
        </Card>
      ))}
      <Keywords />
    </MarketingFrame>
  );
}
