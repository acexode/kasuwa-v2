'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Input, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { BroadcastComposer } from './broadcast-composer';
import { MarketingFrame } from './chrome';
import { useMk, useMkAction, type IntegrationStatus } from './hooks';

type Broadcast = { id: string; name: string; channel: 'whatsapp' | 'sms'; status: string; recipients: number; sent: number; skipped: number; failed: number; scheduledAt: string | null };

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
  const { state } = useAuth();
  const status = useMk<IntegrationStatus>('/marketing/status');
  const list = useMk<Broadcast[]>('/marketing/broadcasts');
  const cancel = useMkAction((id: string) => api.post(`/marketing/broadcasts/${id}/cancel`));
  const workspace = state.me?.memberships.find((m) => m.slug === getTenant())?.name ?? '';

  return (
    <MarketingFrame title={t('broadcasts.title')} section="broadcasts">
      {status.data && !status.data.channelsConfigured && <Banner tone="warning" title={t('broadcasts.channelsOff.title')}>{t('broadcasts.channelsOff.body')}</Banner>}
      <div className="-mx-6 max-sm:-mx-4"><BroadcastComposer workspace={workspace} /></div>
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
