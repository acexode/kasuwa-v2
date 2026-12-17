'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAction, useList } from '@/features/email/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getTenant } from '@/lib/api';

type Campaign = { id: string; name: string; subject: string; status: string };
type Stats = { recipients: number; sent: number; delivered: number; opened: number; clicked: number; bounced: number; complained: number; unsubscribed: number; suppressed: number };
type CList = { id: string; name: string; members: number };
type Topic = { id: string; name: string };

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '0%');

function StatsRow({ id }: { id: string }) {
  const t = useTranslations('campaigns.stats');
  return <StatsGrid id={id} t={t} />;
}

function StatsGrid({ id, t }: { id: string; t: (k: string) => string }) {
  const [s, setS] = useState<Stats | null>(null);
  const load = async () => setS((await api.get<{ data: Stats }>(`/campaigns/${id}/stats`)).data);
  if (!s) return <Button size="sm" variant="ghost" onClick={() => void load()}>{t('show')}</Button>;
  const items: [string, string][] = [
    [t('sent'), String(s.sent)], [t('delivered'), pct(s.delivered, s.sent)], [t('opened'), pct(s.opened, s.sent)], [t('clicked'), pct(s.clicked, s.sent)],
    [t('bounced'), String(s.bounced)], [t('unsubscribed'), String(s.unsubscribed)],
  ];
  return (
    <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
      {items.map(([k, v]) => <div key={k} className="rounded border border-border p-2"><dt className="text-xs text-fg-muted">{k}</dt><dd className="text-md font-semibold">{v}</dd></div>)}
    </dl>
  );
}

export function CampaignsPage() {
  const t = useTranslations('campaigns');
  const campaigns = useList<Campaign>('/campaigns');
  const lists = useList<CList>('/campaigns/lists');
  const topics = useList<Topic>('/campaigns/topics');
  const router = useRouter();
  const [listName, setListName] = useState('');
  const [members, setMembers] = useState('');
  const [listId, setListId] = useState('');
  const [topicName, setTopicName] = useState('');
  const schedule = useAction((id: string) => api.post(`/campaigns/${id}/schedule`, {}), { success: t('scheduled') });
  const cancel = useAction((id: string) => api.post(`/campaigns/${id}/cancel`));
  const resend = useAction((id: string) => api.post<{ data: { id: string } }>(`/campaigns/${id}/resend-non-openers`, {}), { success: t('resendCreated'), onDone: (r) => router.push(`/${getTenant()}/campaigns/${r.data.id}?step=setup`) });
  const createList = useAction(() => api.post('/campaigns/lists', { name: listName }), { onDone: () => setListName('') });
  const addMembers = useAction(() => api.post(`/campaigns/lists/${listId}/members`, { members: members.split(/[\n,;]+/).map((e) => e.trim()).filter(Boolean).map((email) => ({ email })) }), { success: t('membersAdded'), onDone: () => setMembers('') });
  const createTopic = useAction(() => api.post('/campaigns/topics', { name: topicName }), { onDone: () => setTopicName('') });
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <div><Button variant="primary" onClick={() => router.push(`/${getTenant()}/campaigns/new`)}>{t('new')}</Button></div>

      {campaigns.isLoading ? <Skeleton className="h-24" /> : campaigns.data?.map((c) => (
        <Card key={c.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <strong>{c.name}</strong>
            <Tag color={c.status === 'sent' ? 'green' : c.status === 'sending' ? 'blue' : c.status === 'cancelled' ? 'red' : 'gray'}>{t(`status.${c.status}`)}</Tag>
            <span className="text-sm text-fg-muted">{c.subject}</span>
            <span className="ml-auto flex gap-2">
              {c.status === 'draft' && <Link href={`/${getTenant()}/campaigns/${c.id}`} className="inline-flex items-center text-sm font-medium">{t('edit')}</Link>}
              {c.status === 'draft' && <Button size="sm" variant="primary" onClick={() => schedule.mutate(c.id)}>{t('sendNow')}</Button>}
              {c.status === 'sent' && <Button size="sm" onClick={() => resend.mutate(c.id)}>{t('resend')}</Button>}
              {(c.status === 'scheduled' || c.status === 'sending') && <Button size="sm" variant="danger" onClick={() => cancel.mutate(c.id)}>{t('cancel')}</Button>}
            </span>
          </div>
          <StatsRow id={c.id} />
        </Card>
      ))}

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('lists')}</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (listName) createList.mutate(undefined); }}>
          <Input aria-label={t('listName')} placeholder={t('listName')} value={listName} onChange={(e) => setListName(e.target.value)} />
          <Button type="submit">{t('addList')}</Button>
        </form>
        <Field label={t('addMembers')} hint={t('membersHint')}>
          {(id) => (
            <div className="flex flex-col gap-2">
              <Select id={id} value={listId} placeholder={t('pickList')} onValueChange={setListId} options={(lists.data ?? []).map((l) => ({ value: l.id, label: l.name }))} />
              <Textarea aria-label={t('addMembers')} rows={3} value={members} onChange={(e) => setMembers(e.target.value)} />
              <div><Button disabled={!listId || !members} onClick={() => addMembers.mutate(undefined)}>{t('add')}</Button></div>
            </div>
          )}
        </Field>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('topics')}</h2>
        <ul className="flex flex-wrap gap-1">{topics.data?.map((x) => <li key={x.id}><Tag>{x.name}</Tag></li>)}</ul>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (topicName) createTopic.mutate(undefined); }}>
          <Input aria-label={t('topicName')} placeholder={t('topicName')} value={topicName} onChange={(e) => setTopicName(e.target.value)} />
          <Button type="submit">{t('addTopic')}</Button>
        </form>
      </Card>
    </div>
  );
}
