'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import type { Bot } from './bot-designer';

export { chainLinear, newNode, NODE_TYPES } from './flow-model';
export type { BotNode, Flow } from './flow-model';

type Menu = { id: string; name: string; serviceCode: string; status: 'DRAFT' | 'LIVE' | 'OFF'; webhookUrl: string; problems: string[] };

function UssdSection() {
  const t = useTranslations('chatbots');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'ussd');
  const menus = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Menu[] }>('/ussd/menus')).data });
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const create = useMutation({ mutationFn: () => api.post('/ussd/menus', { name, serviceCode: code }), onSuccess: () => { setName(''); setCode(''); void qc.invalidateQueries({ queryKey: key }); }, onError: (e) => notify.error(e) });
  const setStatus = useMutation({ mutationFn: (v: { id: string; status: string }) => api.patch(`/ussd/menus/${v.id}`, { status: v.status }), onSuccess: () => void qc.invalidateQueries({ queryKey: key }), onError: (e) => notify.error(e) });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('ussd.title')}</h2>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name && code) create.mutate(); }}>
        <Input aria-label={t('ussd.name')} placeholder={t('ussd.name')} className="w-48" value={name} onChange={(e) => setName(e.target.value)} />
        <Input aria-label={t('ussd.code')} placeholder="*384*55#" className="w-40" value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit">{t('ussd.add')}</Button>
      </form>
      {menus.isLoading ? <Skeleton className="h-8" /> : (menus.data ?? []).map((m) => (
        <div key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
          <strong>{m.name}</strong><span>{m.serviceCode}</span><Tag color={m.status === 'LIVE' ? 'green' : 'gray'}>{t(`status.${m.status}`)}</Tag>
          <code className="break-all text-xs text-fg-muted">{m.webhookUrl}</code>
          <Button size="sm" onClick={() => setStatus.mutate({ id: m.id, status: m.status === 'LIVE' ? 'OFF' : 'LIVE' })}>{m.status === 'LIVE' ? t('turnOff') : t('goLive')}</Button>
        </div>
      ))}
    </Card>
  );
}

export function ChatbotsPage() {
  const t = useTranslations('chatbots');
  const qc = useQueryClient();
  const tenant = useParams<{ tenant: string }>()?.tenant;
  const key = qk(getTenant(), 'chatbots');
  const bots = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Bot[] }>('/chatbots')).data });
  const [name, setName] = useState('');
  const [channel, setChannel] = useState('ALL');
  const create = useMutation({
    mutationFn: () => api.post('/chatbots', { name, channels: channel === 'ALL' ? [] : [channel] }),
    onSuccess: () => { setName(''); void qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => notify.error(e),
  });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-wrap items-end gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('channel')}>{(id) => <Select id={id} value={channel} onValueChange={setChannel} options={[{ value: 'ALL', label: t('allChannels') }, ...['WHATSAPP', 'SMS', 'WEBCHAT', 'MESSENGER', 'INSTAGRAM', 'TELEGRAM'].map((c) => ({ value: c, label: c }))]} />}</Field>
        <Button variant="primary" disabled={!name || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button>
      </Card>
      {bots.isLoading ? <Skeleton className="h-24" /> : (bots.data ?? []).length === 0 ? null : (
        <ul className="flex flex-col divide-y divide-divider overflow-hidden rounded-[12px] bg-surface shadow-[inset_0_0_0_1px_var(--k-ring)]">
          {(bots.data ?? []).map((b) => (
            <li key={b.id} className="flex items-center gap-3 px-4 py-3">
              <Link href={`/${tenant}/chatbots/${b.id}`} className="flex-1 font-medium text-ink hover:text-jade-text">{b.name}</Link>
              <span className="text-sm text-slate">{t('designer.subtitle', { n: b.flow.nodes.length })}</span>
              <Tag color={b.status === 'LIVE' ? 'green' : 'gray'}>{t(`status.${b.status}`)}</Tag>
            </li>
          ))}
        </ul>
      )}
      <UssdSection />
    </div>
  );
}
