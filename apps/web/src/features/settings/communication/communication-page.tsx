'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, Field, Input, Tabs, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAction, useList } from '@/features/email/hooks';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '../chrome';
import { SendingDomainsPanel } from '@/features/settings-accounts/sending-domains-page';
import { ChannelsOverviewPanel } from './channels-overview';

export type Topic = { id: string; name: string; description: string | null };
export type Suppression = { email: string; reason: string; created_at: string };
export type TopicUnsub = { email: string; topic_id: string; topic_name: string; created_at: string };

export function TopicsPanel() {
  const t = useTranslations('wsettings.communication');
  const confirm = useConfirm();
  const topics = useList<Topic>('/campaigns/topics');
  const [draft, setDraft] = useState({ name: '', description: '' });
  const [editing, setEditing] = useState<string | null>(null);
  const create = useAction(() => api.post('/campaigns/topics', { name: draft.name, description: draft.description || undefined }), { success: t('topicSaved'), onDone: () => setDraft({ name: '', description: '' }) });
  const update = useAction(() => api.patch(`/campaigns/topics/${editing}`, { name: draft.name, description: draft.description || null }), { success: t('topicSaved'), onDone: () => { setEditing(null); setDraft({ name: '', description: '' }); } });
  const remove = useAction((id: string) => api.delete(`/campaigns/topics/${id}`));
  return (
    <div className="flex flex-col gap-4 pt-3">
      <p className="text-sm text-fg-muted">{t('topicsHelp')}</p>
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{editing ? t('editTopic') : t('newTopic')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('topicName')}>{(id) => <Input id={id} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
          <Field label={t('topicDescription')}>{(id) => <Input id={id} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />}</Field>
        </div>
        <div className="flex gap-2">
          <Button variant="primary" disabled={!draft.name} loading={create.isPending || update.isPending} onClick={() => (editing ? update : create).mutate(undefined as never)}>{editing ? t('save') : t('add')}</Button>
          {editing ? <Button variant="ghost" onClick={() => { setEditing(null); setDraft({ name: '', description: '' }); }}>{t('cancel')}</Button> : null}
        </div>
      </Card>
      <Card className="divide-y divide-border p-0">
        {(topics.data ?? []).map((x) => (
          <div key={x.id} className="flex items-center gap-3 p-3">
            <div className="min-w-0 flex-1"><div className="font-medium">{x.name}</div>{x.description ? <div className="text-sm text-fg-muted">{x.description}</div> : null}</div>
            <Button size="sm" variant="ghost" onClick={() => { setEditing(x.id); setDraft({ name: x.name, description: x.description ?? '' }); }}>{t('edit')}</Button>
            <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: t('deleteTopic', { name: x.name }), danger: true })) remove.mutate(x.id); }}>{t('delete')}</Button>
          </div>
        ))}
        {topics.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('noTopics')}</div> : null}
      </Card>
    </div>
  );
}

export function UnsubscribersPanel() {
  const t = useTranslations('wsettings.communication');
  const all = useList<Suppression>('/campaigns/suppressions');
  const byTopic = useList<TopicUnsub>('/campaigns/topic-unsubscribes');
  const [email, setEmail] = useState('');
  const add = useAction(() => api.post('/campaigns/suppressions', { email }), { onDone: () => setEmail('') });
  const remove = useAction((e: string) => api.delete(`/campaigns/suppressions/${encodeURIComponent(e)}`));
  return (
    <div className="flex flex-col gap-4 pt-3">
      <p className="text-sm text-fg-muted">{t('unsubscribersHelp')}</p>
      <Card>
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (email) add.mutate(undefined as never); }}>
          <Field label={t('email')} className="flex-1">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Button type="submit" variant="primary" loading={add.isPending}>{t('block')}</Button>
        </form>
      </Card>
      <Card className="divide-y divide-border p-0">
        {(all.data ?? []).map((s) => (
          <div key={s.email} className="flex items-center gap-3 p-3">
            <div className="min-w-0 flex-1 truncate">{s.email}</div>
            <Tag color={s.reason === 'bounce' || s.reason === 'complaint' ? 'red' : 'gray'}>{t(`reason.${s.reason}`)}</Tag>
            <span className="text-sm text-fg-muted">{new Date(s.created_at).toLocaleDateString()}</span>
            {s.reason === 'unsubscribe' || s.reason === 'manual' ? <Button size="sm" variant="ghost" onClick={() => remove.mutate(s.email)}>{t('resubscribe')}</Button> : null}
          </div>
        ))}
        {all.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('noUnsubscribers')}</div> : null}
      </Card>
      {(byTopic.data ?? []).length > 0 ? (
        <>
          <h3 className="font-medium">{t('byTopic')}</h3>
          <Card className="divide-y divide-border p-0">
            {(byTopic.data ?? []).map((u) => (
              <div key={u.topic_id + u.email} className="flex items-center gap-3 p-3"><span className="flex-1 truncate">{u.email}</span><Tag color="blue">{u.topic_name}</Tag></div>
            ))}
          </Card>
        </>
      ) : null}
    </div>
  );
}

/** Channel overview, sending domains, unsubscribe topics and unsubscribers, plus pointers to the other email settings. */
export function CommunicationPage() {
  const t = useTranslations('wsettings.communication');
  const { tenant } = useParams<{ tenant: string }>();
  return (
    <SettingsPage wide title={t("title")} description={t("description")}>
      <Tabs defaultValue="channels" items={[
        { value: 'channels', label: t('tabs.channels'), content: <ChannelsOverviewPanel /> },
        { value: 'domains', label: t('tabs.domains'), content: <SendingDomainsPanel /> },
        { value: 'topics', label: t('tabs.topics'), content: <TopicsPanel /> },
        { value: 'unsubscribers', label: t('tabs.unsubscribers'), content: <UnsubscribersPanel /> },
        { value: 'email', label: t('tabs.email'), content: (
          <div className="flex flex-col gap-2 pt-3 text-sm">
            <p className="text-fg-muted">{t('emailHelp')}</p>
            <Link className="text-accent underline" href={`/${tenant}/settings/accounts`}>{t('connectedAccounts')}</Link>
            <Link className="text-accent underline" href={`/${tenant}/settings/channels`}>{t('channels')}</Link>
          </div>
        ) },
      ]} />
    </SettingsPage>
  );
}
