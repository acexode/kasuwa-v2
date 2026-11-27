'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Badge, Banner, Button, Card, Field, Input, Select, Switch, Tabs, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { PromptsTab } from './prompts-tab';
import { ToolsTab } from './tools-tab';
import { notify } from '@/shell/notify';
import {
  useAddMcpServer, useAgentRuns, useAgents, useAiSettings, useDeleteAgent, useDeleteMcpServer, useDeleteSkill, useMcpServers, useModels, useRunAgent,
  useSaveAgent, useSaveSettings, useSaveSkill, useSkills, useSyncMcpServer, type Agent, type AgentTrigger, type Skill,
} from '@/features/ai/api';

const csv = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);

export function AiSettingsPage() {
  const t = useTranslations('aiSettings');
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Tabs
        defaultValue="models"
        items={[
          { value: 'models', label: t('tabs.models'), content: <ModelsTab /> },
          { value: 'agents', label: t('tabs.agents'), content: <AgentsTab /> },
          { value: 'prompts', label: t('tabs.prompts'), content: <PromptsTab /> },
          { value: 'tools', label: t('tabs.tools'), content: <ToolsTab /> },
          { value: 'skills', label: t('tabs.skills'), content: <SkillsTab /> },
          { value: 'mcp', label: t('tabs.mcp'), content: <McpTab /> },
        ]}
      />
    </div>
  );
}

export function ModelsTab() {
  const t = useTranslations('aiSettings.models');
  const models = useModels();
  const settings = useAiSettings();
  const save = useSaveSettings();
  const [enabled, setEnabled] = useState<string[] | null>(null);
  const [regions, setRegions] = useState('');
  const [providers, setProviders] = useState('');
  const [sensitive, setSensitive] = useState('');
  const [redaction, setRedaction] = useState(true);
  const [cache, setCache] = useState(true);
  const [retention, setRetention] = useState('90');

  useEffect(() => {
    const s = settings.data;
    if (!s) return;
    setEnabled(s.enabledModels);
    setRegions((s.allowedRegions ?? []).join(', '));
    setProviders((s.allowedProviders ?? []).join(', '));
    setSensitive(s.sensitiveFields.join(', '));
    setRedaction(s.redactionEnabled);
    setCache(s.cacheEnabled);
    setRetention(String(s.auditRetentionDays));
  }, [settings.data]);

  const all = models.data ?? [];
  const isOn = (id: string) => (enabled === null ? true : enabled.includes(id));
  const toggle = (id: string, on: boolean) => {
    const base = enabled ?? all.map((m) => m.id);
    setEnabled(on ? [...new Set([...base, id])] : base.filter((x) => x !== id));
  };

  return (
    <div className="flex flex-col gap-4 py-4">
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('heading')}</h2>
        <p className="text-base text-fg-muted">{t('hint')}</p>
        <ul className="flex flex-col gap-2">
          {all.map((m) => (
            <li key={m.id} className="flex items-center gap-3">
              <Switch checked={isOn(m.id)} onCheckedChange={(v) => toggle(m.id, v)} aria-label={m.label} />
              <span className="font-medium">{m.label}</span>
              <Badge>{t(`tier.${m.tier}`)}</Badge>
              <span className="text-sm text-fg-muted">{m.provider} · {m.region}</span>
              {!m.available ? <span className="text-sm text-fg-subtle">{t('unavailable')}</span> : null}
            </li>
          ))}
        </ul>
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('policy')}</h2>
        <Field label={t('regions')}>{(id) => <Input id={id} value={regions} onChange={(e) => setRegions(e.target.value)} />}</Field>
        <Field label={t('providers')}>{(id) => <Input id={id} value={providers} onChange={(e) => setProviders(e.target.value)} />}</Field>
        <Field label={t('sensitive')}>{(id) => <Input id={id} value={sensitive} onChange={(e) => setSensitive(e.target.value)} />}</Field>
        <Switch checked={redaction} onCheckedChange={setRedaction} label={t('redaction')} />
        <Switch checked={cache} onCheckedChange={setCache} label={t('cache')} />
        <Field label={t('retention')}>{(id) => <Input id={id} inputMode="numeric" value={retention} onChange={(e) => setRetention(e.target.value)} />}</Field>
        <div>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() =>
              save.mutate(
                {
                  enabledModels: enabled,
                  allowedRegions: csv(regions).length ? csv(regions) : null,
                  allowedProviders: csv(providers).length ? csv(providers) : null,
                  sensitiveFields: csv(sensitive),
                  redactionEnabled: redaction,
                  cacheEnabled: cache,
                  auditRetentionDays: Math.min(1095, Math.max(1, Number(retention) || 90)),
                },
                { onSuccess: () => notify.success(t('saved')), onError: (e) => notify.error(e) },
              )
            }
          >
            {t('save')}
          </Button>
        </div>
      </Card>
    </div>
  );
}

const EMPTY_AGENT: Partial<Agent> & { name: string } = { name: '', prompt: '', modelTier: 'smart', tools: [], roleId: null, triggers: [], isActive: true };

export function AgentsTab() {
  const t = useTranslations('aiSettings.agents');
  const agents = useAgents();
  const save = useSaveAgent();
  const del = useDeleteAgent();
  const run = useRunAgent();
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<Agent> & { name: string }>(EMPTY_AGENT);
  const [triggers, setTriggers] = useState('[]');
  const runs = useAgentRuns(sel);

  const pick = (a: Agent | null) => {
    setSel(a?.id ?? null);
    setDraft(a ?? EMPTY_AGENT);
    setTriggers(JSON.stringify(a?.triggers ?? [], null, 2));
  };

  const submit = () => {
    let parsed: AgentTrigger[];
    try {
      parsed = JSON.parse(triggers) as AgentTrigger[];
    } catch {
      notify.error(t('invalidTriggers'));
      return;
    }
    save.mutate({ ...draft, triggers: parsed }, { onSuccess: (a) => { notify.success(a.name); pick(a); }, onError: (e) => notify.error(e) });
  };

  return (
    <div className="grid gap-4 py-4 md:grid-cols-[14rem_1fr]">
      <Card className="flex flex-col gap-1 p-2">
        <Button size="sm" variant="secondary" onClick={() => pick(null)}>{t('new')}</Button>
        {(agents.data ?? []).length === 0 ? <p className="p-2 text-sm text-fg-muted">{t('empty')}</p> : null}
        {(agents.data ?? []).map((a) => (
          <button key={a.id} type="button" onClick={() => pick(a)} className={`rounded px-2 py-1.5 text-left text-base hover:bg-surface-hover ${a.id === sel ? 'bg-surface-active' : ''}`}>
            {a.name} {!a.isActive ? <Badge>off</Badge> : null}
          </button>
        ))}
      </Card>
      <div className="flex flex-col gap-4">
        <Card className="flex flex-col gap-3">
          <Field label={t('name')}>{(id) => <Input id={id} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
          <Field label={t('prompt')}>{(id) => <Textarea id={id} rows={5} value={draft.prompt ?? ''} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />}</Field>
          <Field label={t('tier')}>
            {(id) => <Select id={id} value={draft.modelTier ?? 'smart'} onValueChange={(v) => setDraft({ ...draft, modelTier: v as 'fast' | 'smart' })} options={[{ value: 'fast', label: 'Fast' }, { value: 'smart', label: 'Smart' }]} />}
          </Field>
          <Field label={t('tools')}>{(id) => <Input id={id} value={(draft.tools ?? []).join(', ')} onChange={(e) => setDraft({ ...draft, tools: csv(e.target.value) })} />}</Field>
          <Field label={t('role')}>{(id) => <Input id={id} value={draft.roleId ?? ''} onChange={(e) => setDraft({ ...draft, roleId: e.target.value || null })} />}</Field>
          <Field label={t('triggers')}>{(id) => <Textarea id={id} rows={5} className="font-mono text-sm" value={triggers} onChange={(e) => setTriggers(e.target.value)} />}</Field>
          <Switch checked={draft.isActive ?? true} onCheckedChange={(v) => setDraft({ ...draft, isActive: v })} label={t('active')} />
          <div className="flex gap-2">
            <Button variant="primary" loading={save.isPending} disabled={!draft.name} onClick={submit}>{t('save')}</Button>
            {sel ? <Button variant="secondary" loading={run.isPending} onClick={() => run.mutate({ id: sel }, { onError: (e) => notify.error(e) })}>{t('run')}</Button> : null}
            {sel ? <Button variant="danger" onClick={() => del.mutate(sel, { onSuccess: () => pick(null) })}>{t('delete')}</Button> : null}
          </div>
        </Card>
        {sel ? (
          <Card className="flex flex-col gap-2">
            <h3 className="text-md font-semibold">{t('runs')}</h3>
            {(runs.data ?? []).length === 0 ? <p className="text-sm text-fg-muted">{t('noRuns')}</p> : null}
            <ul className="flex flex-col gap-1">
              {(runs.data ?? []).map((r) => (
                <li key={r.id} className="flex items-center gap-2 text-base">
                  <Badge tone={r.status === 'completed' ? 'primary' : r.status === 'failed' ? 'danger' : 'neutral'}>{r.status}</Badge>
                  <span className="text-fg-muted">{new Date(r.created_at).toLocaleString()}</span>
                  {r.error ? <span className="text-sm text-danger">{r.error}</span> : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

export function SkillsTab() {
  const t = useTranslations('aiSettings.skills');
  const skills = useSkills();
  const save = useSaveSkill();
  const del = useDeleteSkill();
  const [draft, setDraft] = useState<Pick<Skill, 'name' | 'label' | 'description' | 'body' | 'isActive'>>({ name: '', label: '', description: '', body: '', isActive: true });
  return (
    <div className="grid gap-4 py-4 md:grid-cols-[14rem_1fr]">
      <Card className="flex flex-col gap-1 p-2">
        <Button size="sm" variant="secondary" onClick={() => setDraft({ name: '', label: '', description: '', body: '', isActive: true })}>{t('new')}</Button>
        {(skills.data ?? []).map((s) => (
          <button key={s.id} type="button" onClick={() => setDraft(s)} className="rounded px-2 py-1.5 text-left text-base hover:bg-surface-hover">
            {s.label} {s.isSystem ? <Badge>{t('system')}</Badge> : null}
          </button>
        ))}
      </Card>
      <Card className="flex flex-col gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
        <Field label={t('label')}>{(id) => <Input id={id} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />}</Field>
        <Field label={t('description')}>{(id) => <Input id={id} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />}</Field>
        <Field label={t('body')}>{(id) => <Textarea id={id} rows={10} className="font-mono text-sm" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />}</Field>
        <div className="flex gap-2">
          <Button variant="primary" loading={save.isPending} disabled={!draft.name || !draft.label || !draft.body} onClick={() => save.mutate(draft, { onError: (e) => notify.error(e) })}>{t('save')}</Button>
          {draft.name ? <Button variant="danger" onClick={() => del.mutate(draft.name)}>{t('delete')}</Button> : null}
        </div>
      </Card>
    </div>
  );
}

export function McpTab() {
  const t = useTranslations('aiSettings.mcp');
  const qc = useQueryClient();
  const settings = useAiSettings();
  const save = useSaveSettings();
  const servers = useMcpServers();
  const add = useAddMcpServer();
  const sync = useSyncMcpServer();
  const del = useDeleteMcpServer();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [keyLabel, setKeyLabel] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const keys = useQuery({ queryKey: ['ai', 'mcp-keys'], queryFn: async () => (await api.get<ItemResponse<Array<{ id: string; label: string; revoked: boolean }>>>('/mcp/api-keys')).data });
  const createKey = useMutation({
    mutationFn: async () => (await api.post<ItemResponse<{ key: string }>>('/mcp/api-keys', { label: keyLabel })).data,
    onSuccess: (d) => { setNewKey(d.key); setKeyLabel(''); void qc.invalidateQueries({ queryKey: ['ai', 'mcp-keys'] }); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => api.delete(`/mcp/api-keys/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['ai', 'mcp-keys'] }) });
  const enabled = settings.data?.mcpClientEnabled ?? false;

  return (
    <div className="flex flex-col gap-4 py-4">
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('keys')}</h2>
        <p className="text-base text-fg-muted">{t('keysHint')}</p>
        {newKey ? <Banner tone="warning" title={t('keyOnce')}><code className="break-all">{newKey}</code></Banner> : null}
        <div className="flex items-end gap-2">
          <Field label={t('keyLabel')} className="flex-1">{(id) => <Input id={id} value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} />}</Field>
          <Button variant="primary" disabled={!keyLabel} loading={createKey.isPending} onClick={() => createKey.mutate(undefined, { onError: (e) => notify.error(e) })}>{t('createKey')}</Button>
        </div>
        <ul className="flex flex-col gap-1">
          {(keys.data ?? []).filter((k) => !k.revoked).map((k) => (
            <li key={k.id} className="flex items-center gap-2 text-base">{k.label}<Button size="sm" variant="ghost" onClick={() => revoke.mutate(k.id)}>{t('revoke')}</Button></li>
          ))}
        </ul>
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('heading')}</h2>
        <p className="text-base text-fg-muted">{t('hint')}</p>
        <Switch checked={enabled} onCheckedChange={(v) => save.mutate({ mcpClientEnabled: v })} label={t('enable')} />
        {enabled ? (
          <>
            <div className="grid gap-2 md:grid-cols-3">
              <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
              <Field label={t('url')}>{(id) => <Input id={id} value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>
              <Field label={t('token')}>{(id) => <Input id={id} type="password" value={token} onChange={(e) => setToken(e.target.value)} />}</Field>
            </div>
            <div>
              <Button variant="primary" disabled={!name || !url} loading={add.isPending} onClick={() => add.mutate({ name, url, auth: token ? { type: 'bearer', token } : { type: 'none' } }, { onSuccess: () => { setName(''); setUrl(''); setToken(''); }, onError: (e) => notify.error(e) })}>{t('add')}</Button>
            </div>
            <ul className="flex flex-col gap-2">
              {(servers.data ?? []).map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 text-base">
                  <span className="font-medium">{s.name}</span>
                  <span className="text-fg-muted">{s.url}</span>
                  <Badge>{t('tools', { count: s.tools.length })}</Badge>
                  <Button size="sm" variant="secondary" loading={sync.isPending} onClick={() => sync.mutate(s.id, { onError: (e) => notify.error(e) })}>{t('sync')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => del.mutate(s.id)}>{t('revoke')}</Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Card>
    </div>
  );
}
