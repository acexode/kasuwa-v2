'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Checkbox, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { put, post, useAct, useGet } from './hooks';

type Connection = { id: string; provider: string; name: string; active: boolean; isDefault: boolean; hasApiToken: boolean; webhookPath: string; config: Record<string, unknown> };
type AgentRow = { externalAgentId: string; provider: string; memberId: string | null; state: string };
type Policy = { id: string; programmeId: string | null; retentionDays: number | null; legalHold: boolean };

function ConnectionForm() {
  const t = useTranslations('telephony.admin');
  const [f, setF] = useState({ provider: 'dialler', name: '', baseUrl: '', externalTenantId: '', consoleUrl: '', apiToken: '', enforceConsent: false });
  const [secret, setSecret] = useState<{ path: string; secret: string } | null>(null);
  const create = useAct(
    () => post<{ webhookSecret: string; webhookPath: string }>('/telephony/connections', {
      provider: f.provider, name: f.name, isDefault: true,
      config: { baseUrl: f.baseUrl || undefined, externalTenantId: f.externalTenantId || undefined, consoleUrl: f.consoleUrl || undefined, enforceConsent: f.enforceConsent },
      secrets: f.apiToken ? { apiToken: f.apiToken } : undefined,
    }),
    { onDone: (r) => setSecret({ path: r.webhookPath, secret: r.webhookSecret }) },
  );
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('newConnection')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('provider')}>{(id) => <Select id={id} value={f.provider} onValueChange={(v) => setF({ ...f, provider: v })} options={[{ value: 'dialler', label: t('providerDialler') }, { value: 'fake', label: t('providerFake') }]} />}</Field>
        <Field label={t('name')}>{(id) => <Input id={id} value={f.name} onChange={set('name')} />}</Field>
        <Field label={t('baseUrl')}>{(id) => <Input id={id} value={f.baseUrl} onChange={set('baseUrl')} placeholder="https://dialler.example.com" />}</Field>
        <Field label={t('externalTenantId')}>{(id) => <Input id={id} value={f.externalTenantId} onChange={set('externalTenantId')} />}</Field>
        <Field label={t('consoleUrl')}>{(id) => <Input id={id} value={f.consoleUrl} onChange={set('consoleUrl')} />}</Field>
        <Field label={t('apiToken')}>{(id) => <Input id={id} type="password" value={f.apiToken} onChange={set('apiToken')} autoComplete="off" />}</Field>
      </div>
      <Checkbox checked={f.enforceConsent} onCheckedChange={(v) => setF({ ...f, enforceConsent: v === true })} label={t('enforceConsent')} />
      <div><Button variant="primary" disabled={!f.name} loading={create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      {secret && (
        <Banner tone="success" title={t('secretTitle')}>
          <p>{t('secretHint')}</p>
          <p className="break-all font-mono text-sm">{secret.path}</p>
          <p className="break-all font-mono text-sm" data-testid="webhook-secret">{secret.secret}</p>
        </Banner>
      )}
    </Card>
  );
}

function AgentMapping() {
  const t = useTranslations('telephony.admin');
  const agents = useGet<AgentRow[]>('/telephony/agents');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const save = useAct((a: AgentRow) => put(`/telephony/agents/${a.provider}/${a.externalAgentId}`, { memberId: (draft[a.externalAgentId] ?? a.memberId ?? '') || null }), { success: t('saved') });
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-md font-semibold">{t('agents')}</h2>
      <p className="text-sm text-fg-muted">{t('agentsHint')}</p>
      {agents.isLoading ? <Skeleton className="h-12" /> : agents.data?.map((a) => (
        <div key={a.externalAgentId} className="flex items-center gap-2">
          <span className="w-40 truncate font-mono text-sm">{a.externalAgentId}</span><Tag>{a.state}</Tag>
          <Input aria-label={t('memberId')} placeholder={t('memberId')} value={draft[a.externalAgentId] ?? a.memberId ?? ''} onChange={(e) => setDraft({ ...draft, [a.externalAgentId]: e.target.value })} />
          <Button size="sm" onClick={() => save.mutate(a)}>{t('save')}</Button>
        </div>
      ))}
      {!agents.isLoading && !agents.data?.length && <p className="text-sm text-fg-muted">{t('noAgents')}</p>}
    </Card>
  );
}

function Policies() {
  const t = useTranslations('telephony.admin');
  const policies = useGet<Policy[]>('/telephony/recording-policies');
  const [days, setDays] = useState('');
  const [hold, setHold] = useState(false);
  const save = useAct(() => put('/telephony/recording-policies', { retentionDays: days ? Number(days) : null, legalHold: hold }), { success: t('saved') });
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-md font-semibold">{t('retention')}</h2>
      {policies.data?.map((p) => <p key={p.id} className="text-sm">{p.programmeId ?? t('allProgrammes')}: {p.retentionDays ? t('days', { count: p.retentionDays }) : t('forever')}{p.legalHold ? ` · ${t('legalHold')}` : ''}</p>)}
      <div className="flex items-end gap-2">
        <Field label={t('retentionDays')}>{(id) => <Input id={id} type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} />}</Field>
        <Checkbox checked={hold} onCheckedChange={(v) => setHold(v === true)} label={t('legalHold')} />
        <Button onClick={() => save.mutate(undefined)} loading={save.isPending}>{t('save')}</Button>
      </div>
    </Card>
  );
}

export function TelephonyAdminPage() {
  const t = useTranslations('telephony.admin');
  const conns = useGet<Connection[]>('/telephony/connections');
  const remove = useAct((id: string) => import('@/lib/api').then(({ api }) => api.delete(`/telephony/connections/${id}`)));
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {conns.isLoading ? <Skeleton className="h-16" /> : conns.data?.map((c) => (
        <Card key={c.id} className="flex flex-col gap-1">
          <div className="flex items-center gap-2"><strong>{c.name}</strong><Tag>{c.provider}</Tag>{c.isDefault && <Tag color="green">{t('default')}</Tag>}{!c.hasApiToken && <Tag color="amber">{t('noToken')}</Tag>}
            <Button size="sm" variant="danger" className="ml-auto" onClick={() => remove.mutate(c.id)}>{t('delete')}</Button></div>
          <p className="break-all font-mono text-xs text-fg-muted">{c.webhookPath}</p>
        </Card>
      ))}
      <ConnectionForm />
      <AgentMapping />
      <Policies />
    </div>
  );
}
