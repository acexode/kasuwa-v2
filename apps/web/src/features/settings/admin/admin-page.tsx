'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Banner, Card, Select, Switch, Tabs, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { SettingsPage } from '../chrome';
import { useAction, useData } from '../security/use-s1';
import { AppsHealthPanel, WorkersPanel } from './monitoring-panels';

type Health = { status: string; uptimeSeconds: number; nodeVersion: string; environment: string; tenants: number; users: number; indicators: { id: string; label: string; status: string; latencyMs: number }[] };
type Queue = { name: string; counts: Record<string, number> };
type Job = { id: string | null; name: string; attemptsMade: number; failedReason: string | null; timestamp: number };
type Cfg = { name: string; value: string; masked: boolean };
type Ws = { id: string; slug: string; name: string; status: string; members: number; lab: { key: string; label: string; enabled: boolean }[] };

const duration = (s: number) => `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;

function HealthPanel() {
  const t = useTranslations('wsettings.admin');
  const q = useData<Health>('/admin/health');
  const h = q.data;
  if (!h) return null;
  return (
    <div className="flex flex-col gap-3 pt-3">
      <div className="grid gap-3 sm:grid-cols-4">
        {[[t('status'), h.status], [t('uptime'), duration(h.uptimeSeconds)], [t('workspaces'), String(h.tenants)], [t('users'), String(h.users)]].map(([k, v]) => (
          <Card key={k}><div className="text-sm text-fg-muted">{k}</div><div className="text-lg font-semibold">{v}</div></Card>
        ))}
      </div>
      <Card className="divide-y divide-border p-0">
        {h.indicators.map((i) => (
          <div key={i.id} className="flex items-center gap-3 p-3"><span className="flex-1 font-medium">{i.label}</span><span className="text-sm text-fg-muted">{i.latencyMs} ms</span><Tag color={i.status === 'ok' ? 'green' : 'red'}>{i.status}</Tag></div>
        ))}
      </Card>
      <p className="text-sm text-fg-muted">{t('runtime', { node: h.nodeVersion, env: h.environment })}</p>
    </div>
  );
}

function QueuesPanel() {
  const t = useTranslations('wsettings.admin');
  const q = useData<Queue[]>('/admin/queues');
  const [sel, setSel] = useState<string>('');
  const name = sel || q.data?.[0]?.name || '';
  const jobs = useData<Job[]>(`/admin/queues/${encodeURIComponent(name)}/jobs?state=failed`, !!name);
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Card className="divide-y divide-border p-0">
        {(q.data ?? []).map((x) => (
          <button key={x.name} type="button" onClick={() => setSel(x.name)} className={`flex w-full items-center gap-3 p-3 text-left ${x.name === name ? 'bg-surface-hover' : ''}`}>
            <span className="flex-1 font-medium">{x.name}</span>
            {(['waiting', 'active', 'delayed', 'failed'] as const).map((k) => <Tag key={k} color={k === 'failed' && (x.counts[k] ?? 0) > 0 ? 'red' : 'gray'}>{t(`jobs.${k}`)}: {x.counts[k] ?? 0}</Tag>)}
          </button>
        ))}
        {q.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('noQueues')}</div> : null}
      </Card>
      {name ? <h3 className="font-medium">{t('failedJobs', { name })}</h3> : null}
      <Card className="divide-y divide-border p-0">
        {(jobs.data ?? []).map((j) => (
          <div key={j.id ?? j.timestamp} className="p-3 text-sm"><div className="font-medium">{j.name} <span className="text-fg-muted">#{j.id} · {t('attempts', { n: j.attemptsMade })}</span></div><div className="text-danger">{j.failedReason}</div></div>
        ))}
        {name && jobs.data?.length === 0 ? <div className="p-3 text-fg-muted">{t('noFailed')}</div> : null}
      </Card>
    </div>
  );
}

function ConfigPanel() {
  const t = useTranslations('wsettings.admin');
  const q = useData<Cfg[]>('/admin/config');
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Banner tone="info">{t('configReadOnly')}</Banner>
      <Card className="divide-y divide-border p-0">
        {(q.data ?? []).map((c) => (
          <div key={c.name} className="flex items-center gap-3 p-3 text-sm"><code className="w-64 shrink-0 truncate">{c.name}</code><code className="min-w-0 flex-1 truncate text-fg-muted">{c.value || t('empty')}</code>{c.masked ? <Tag color="amber">{t('masked')}</Tag> : null}</div>
        ))}
      </Card>
    </div>
  );
}

function FlagsPanel() {
  const t = useTranslations('wsettings.admin');
  const q = useData<Ws[]>('/admin/workspaces');
  const [pick, setPick] = useState('');
  const ws = q.data?.find((w) => w.id === pick) ?? q.data?.[0];
  const toggle = useAction((a: { id: string; key: string; enabled: boolean }) => api.put(`/admin/workspaces/${a.id}/flags/${a.key}`, { enabled: a.enabled }));
  if (!ws) return null;
  return (
    <div className="flex flex-col gap-3 pt-3">
      <Select className="w-80" value={ws.id} options={(q.data ?? []).map((w) => ({ value: w.id, label: `${w.name} (${w.slug}) · ${w.members}` }))} onValueChange={setPick} aria-label={t('workspace')} />
      <Card className="divide-y divide-border p-0">
        {ws.lab.map((f) => (
          <div key={f.key} className="flex items-center justify-between p-3"><span>{f.label}</span><Switch label={f.label} checked={f.enabled} onCheckedChange={(enabled) => toggle.mutate({ id: ws.id, key: f.key, enabled })} /></div>
        ))}
      </Card>
    </div>
  );
}

/** Instance operator console: health, queues, read-only configuration and per-workspace feature flags. */
export function AdminPage() {
  const t = useTranslations('wsettings.admin');
  const access = useData<{ isInstanceAdmin: boolean }>('/admin/access');
  if (access.data && !access.data.isInstanceAdmin) {
    return <SettingsPage title={t('title')}><Banner tone="danger">{t('forbidden')}</Banner></SettingsPage>;
  }
  return (
    <SettingsPage title={t('title')} description={t('description')} wide>
      {access.data ? (
        <Tabs defaultValue="health" items={[
          { value: 'health', label: t('tabs.health'), content: <HealthPanel /> },
          { value: 'queues', label: t('tabs.queues'), content: <QueuesPanel /> },
          { value: 'workers', label: t('tabs.workers'), content: <WorkersPanel /> },
          { value: 'apps', label: t('tabs.apps'), content: <AppsHealthPanel /> },
          { value: 'config', label: t('tabs.config'), content: <ConfigPanel /> },
          { value: 'flags', label: t('tabs.flags'), content: <FlagsPanel /> },
        ]} />
      ) : null}
    </SettingsPage>
  );
}
