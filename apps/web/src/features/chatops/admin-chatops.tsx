'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAdminAction, useAdminList } from '../portal/admin-hooks';

type Install = { id: string; provider: 'slack' | 'teams' | 'log'; teamName: string | null; externalTeamId: string; defaultChannel: string | null };
type Route = { eventType: string; channel: string };
type Msg = { id: string; eventType: string; channel: string | null; status: string; error: string | null; createdAt: string };
const EVENTS = ['assignment', 'mention', 'approval', 'sla.warning', 'sla.breached'];

function Routes({ install }: { install: Install }) {
  const t = useTranslations('chatops.routes');
  const q = useAdminList<(Route & { enabled: boolean })[]>('chatops', `/chatops/installs/${install.id}/routes`);
  const [draft, setDraft] = useState({ eventType: 'approval', channel: install.defaultChannel ?? '' });
  const save = useAdminAction('chatops', (routes: Route[]) => api.put(`/chatops/installs/${install.id}/routes`, routes), { success: t('saved') });
  const current: Route[] = (q.data ?? []).map((r) => ({ eventType: r.eventType, channel: r.channel }));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-2">{current.map((r) => <li key={`${r.eventType}:${r.channel}`}><Tag onRemove={() => save.mutate(current.filter((x) => x !== r))} removeLabel={t('remove')}>{t(`events.${r.eventType}`)} → {r.channel}</Tag></li>)}</ul>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('event')}>{() => <Select value={draft.eventType} onValueChange={(v) => setDraft({ ...draft, eventType: v })} options={EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />}</Field>
        <Field label={install.provider === 'slack' ? t('slackChannel') : t('channel')}>{(id) => <Input id={id} value={draft.channel} onChange={(e) => setDraft({ ...draft, channel: e.target.value })} />}</Field>
        <Button variant="secondary" disabled={!draft.channel} onClick={() => save.mutate([...current, draft])}>{t('add')}</Button>
      </div>
    </div>
  );
}

export function ChatOpsAdminPage() {
  const t = useTranslations('chatops.admin');
  const installs = useAdminList<Install[]>('chatops', '/chatops/installs');
  const links = useAdminList<{ id: string; provider: string; teamName: string | null }[]>('chatops', '/chatops/links');
  const log = useAdminList<Msg[]>('chatops', '/chatops/messages');
  const [teams, setTeams] = useState({ externalTeamId: '', teamName: '', webhookUrl: '', securityToken: '' });
  const [code, setCode] = useState('');
  const slack = useAdminAction('chatops', async () => (await api.get<{ data: { url: string } }>('/chatops/slack/install-url')).data.url, { onDone: (url) => { window.location.href = url; } });
  const addTeams = useAdminAction('chatops', () => api.post('/chatops/installs', { provider: 'teams', externalTeamId: teams.externalTeamId, teamName: teams.teamName || undefined, secrets: { webhookUrl: teams.webhookUrl, securityToken: teams.securityToken || undefined } }), { success: t('teamsAdded'), onDone: () => setTeams({ externalTeamId: '', teamName: '', webhookUrl: '', securityToken: '' }) });
  const revoke = useAdminAction('chatops', (id: string) => api.delete(`/chatops/installs/${id}`));
  const test = useAdminAction('chatops', (id: string) => api.post(`/chatops/installs/${id}/test`), { success: t('testSent') });
  const confirm = useAdminAction('chatops', () => api.post('/chatops/links/confirm', { code }), { success: t('linked'), onDone: () => setCode('') });
  const unlink = useAdminAction('chatops', (id: string) => api.delete(`/chatops/links/${id}`));
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('connect')}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <Card className="flex flex-col gap-2"><h3 className="font-medium">Slack</h3><p className="text-sm text-fg-muted">{t('slackHint')}</p><Button variant="primary" className="self-start" loading={slack.isPending} onClick={() => slack.mutate(undefined)}>{t('addSlack')}</Button></Card>
          <Card className="flex flex-col gap-2">
            <h3 className="font-medium">Microsoft Teams</h3>
            <Field label={t('teamsId')}>{(id) => <Input id={id} value={teams.externalTeamId} onChange={(e) => setTeams({ ...teams, externalTeamId: e.target.value })} />}</Field>
            <Field label={t('teamsName')}>{(id) => <Input id={id} value={teams.teamName} onChange={(e) => setTeams({ ...teams, teamName: e.target.value })} />}</Field>
            <Field label={t('webhook')} hint={t('webhookHint')}>{(id) => <Input id={id} type="url" value={teams.webhookUrl} onChange={(e) => setTeams({ ...teams, webhookUrl: e.target.value })} />}</Field>
            <Field label={t('securityToken')} hint={t('securityHint')}>{(id) => <Input id={id} type="password" value={teams.securityToken} onChange={(e) => setTeams({ ...teams, securityToken: e.target.value })} />}</Field>
            <Button variant="primary" className="self-start" disabled={!teams.externalTeamId || !teams.webhookUrl} loading={addTeams.isPending} onClick={() => addTeams.mutate(undefined)}>{t('addTeams')}</Button>
          </Card>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('installed')}</h2>
        {installs.isLoading ? <Skeleton className="h-24" /> : !installs.data?.length ? <EmptyState title={t('none')} /> : installs.data.map((i) => (
          <Card key={i.id} className="flex flex-col gap-3">
            <div className="flex items-center gap-2"><span className="font-medium">{i.teamName ?? i.externalTeamId}</span><Tag>{i.provider}</Tag><span className="ml-auto flex gap-2"><Button size="sm" variant="secondary" onClick={() => test.mutate(i.id)}>{t('test')}</Button><Button size="sm" variant="danger" onClick={() => revoke.mutate(i.id)}>{t('remove')}</Button></span></div>
            <Routes install={i} />
          </Card>
        ))}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t('myAccount')}</h2>
        <Banner tone="info">{t('linkHint')}</Banner>
        <div className="flex items-end gap-2"><Field label={t('code')}>{(id) => <Input id={id} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />}</Field><Button variant="primary" disabled={code.length < 4} loading={confirm.isPending} onClick={() => confirm.mutate(undefined)}>{t('link')}</Button></div>
        <ul className="flex flex-col gap-2">{links.data?.map((l) => <li key={l.id}><Card className="flex items-center gap-2"><Tag>{l.provider}</Tag>{l.teamName}<Button className="ml-auto" size="sm" variant="ghost" onClick={() => unlink.mutate(l.id)}>{t('unlink')}</Button></Card></li>)}</ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">{t('log')}</h2>
        <ul className="flex flex-col gap-1">{log.data?.slice(0, 20).map((m) => <li key={m.id} className="flex gap-2 text-sm"><Tag color={m.status === 'sent' ? 'green' : m.status === 'failed' ? 'red' : 'gray'}>{m.status}</Tag><span>{m.eventType}</span><span className="text-fg-muted">{m.channel}</span>{m.error && <span className="text-danger">{m.error}</span>}</li>)}</ul>
      </section>
    </div>
  );
}
