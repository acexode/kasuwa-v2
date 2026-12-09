'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Banner, Button, Card, Field, Input, Select, Skeleton, Switch, Textarea, toast, PlusIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { SettingsPage } from '@/features/settings/chrome';
import { Pill, RelayTabs, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { fmt, useObjectStats } from './data-ui';
import { NewFieldSheet } from './new-field-sheet';
import { RollupDialog } from './rollup-dialog';
import { errText, type AdminObject } from './admin-model';
import { DuplicatesTab } from './duplicates-tab';
import { FieldsTab } from './fields-tab';
import { IndexesTab } from './indexes-tab';
import { useAdminObjects } from './objects-admin-page';
import { RelationshipsTab } from './relationships-tab';
import { ObjectSettingsTab } from './settings-tab';
import { TranslationsTab } from './translations-tab';

type Rule = { id: string; name: string; expression: string; errorMessage: string; errorField: string | null; isActive: boolean };

function RulesTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const key = qk(getTenant(), 'metadata', 'rules', object.id);
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: Rule[] }>(`/metadata/objects/${object.id}/validation-rules`)).data });
  const [r, setR] = useState({ name: '', expression: '', errorMessage: '', errorField: '' });
  const [sample, setSample] = useState('{}');
  const [result, setResult] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const payload = () => ({ ...r, errorField: r.errorField || null });
  const save = useMutation({ mutationFn: () => api.post(`/metadata/objects/${object.id}/validation-rules`, payload()), onSuccess: () => { void refresh(); setR({ name: '', expression: '', errorMessage: '', errorField: '' }); } });
  const toggle = useMutation({ mutationFn: (x: Rule) => api.patch(`/metadata/validation-rules/${x.id}`, { isActive: !x.isActive }), onSuccess: () => void refresh() });
  const remove = useMutation({ mutationFn: (x: Rule) => api.delete(`/metadata/validation-rules/${x.id}`), onSuccess: () => void refresh() });
  const test = useMutation({
    mutationFn: () => {
      let record: unknown = {};
      try { record = JSON.parse(sample); } catch { /* shown as a failed test below */ }
      return api.post<{ data: { passes: boolean } }>(`/metadata/objects/${object.id}/validation-rules/test`, { expression: r.expression, errorMessage: r.errorMessage || 'Validation failed', record });
    },
    onSuccess: (x) => setResult(x.data.passes ? t('testPasses') : t('testFails')),
    onError: (e) => setResult(errText(e) ?? 'Error'),
  });
  return (
    <div className="flex flex-col gap-4">
      {rules.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      {rules.data?.length === 0 ? <p className="text-fg-muted">{t('noRules')}</p> : null}
      <Card className="divide-y divide-border p-0">
        {(rules.data ?? []).map((x) => (
          <div key={x.id} className="flex items-center justify-between gap-3 px-4 py-2">
            <div className="min-w-0"><div className="font-medium">{x.name}</div><code className="text-fg-muted">{x.expression}</code></div>
            <div className="flex items-center gap-2">
              <Switch checked={x.isActive} onCheckedChange={() => toggle.mutate(x)} label={t('active')} />
              <Button variant="ghost" onClick={() => remove.mutate(x)}>{t('delete')}</Button>
            </div>
          </div>
        ))}
      </Card>
      <Card className="flex flex-col gap-3">
        <Field label={t('label')}>{(id) => <Input id={id} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />}</Field>
        <Field label={t('expression')}>{(id) => <Textarea id={id} value={r.expression} onChange={(e) => setR({ ...r, expression: e.target.value })} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('errorMessage')}>{(id) => <Input id={id} value={r.errorMessage} onChange={(e) => setR({ ...r, errorMessage: e.target.value })} />}</Field>
          <Field label={t('errorField')}>{(id) => <Select id={id} value={r.errorField || '_none'} onValueChange={(v) => setR({ ...r, errorField: v === '_none' ? '' : v })} options={[{ value: '_none', label: '-' }, ...object.fields.map((f) => ({ value: f.apiName, label: f.label }))]} />}</Field>
        </div>
        <Field label={t('testRecord')}>{(id) => <Textarea id={id} value={sample} onChange={(e) => setSample(e.target.value)} />}</Field>
        {result ? <Banner tone="info">{result}</Banner> : null}
        {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!r.expression} onClick={() => test.mutate()}>{t('test')}</Button>
          <Button variant="primary" disabled={!r.name || !r.expression || !r.errorMessage || save.isPending} onClick={() => save.mutate()}>{t('save')}</Button>
        </div>
      </Card>
    </div>
  );
}

type IndexStatus = { status: 'queued' | 'running' | 'done' | 'failed'; total: number; processed: number; error: string | null };

function SearchTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const qc = useQueryClient();
  const key = qk(getTenant(), 'metadata', 'search-config', object.id);
  const statusKey = qk(getTenant(), 'metadata', 'search-index-status', object.id);
  const cfg = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: { fields: string[] } }>(`/metadata/objects/${object.id}/search-config`)).data });
  const [text, setText] = useState<string | null>(null);
  const value = text ?? (cfg.data?.fields ?? []).join(', ');
  const save = useMutation({
    mutationFn: () => api.put(`/metadata/objects/${object.id}/search-config`, { fields: value.split(',').map((s) => s.trim()).filter(Boolean) }),
    onSuccess: () => { toast({ title: t('saved'), variant: 'success' }); void qc.invalidateQueries({ queryKey: statusKey }); },
  });
  // The index is built in the background; poll while it runs.
  const status = useQuery({
    queryKey: statusKey,
    queryFn: async () => (await api.get<{ data: IndexStatus | null }>(`/metadata/objects/${object.id}/search-index-status`)).data,
    refetchInterval: (q) => (q.state.data?.status === 'queued' || q.state.data?.status === 'running' ? 1500 : false),
  });
  const rebuild = useMutation({ mutationFn: () => api.post(`/metadata/objects/${object.id}/search-reindex`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: statusKey }) });
  const st = status.data;
  const busy = st?.status === 'queued' || st?.status === 'running';
  return (
    <Card className="flex flex-col gap-3">
      <Field label={t('searchHint')}>{(id) => <Input id={id} value={value} onChange={(e) => setText(e.target.value)} />}</Field>
      {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
      {st ? (
        <p role="status" className={st.status === 'failed' ? 'text-status-critical-text' : 'text-fg-muted'}>
          {st.status === 'queued' ? t('indexQueued') : st.status === 'running' ? t('indexRunning', { done: st.processed, total: st.total }) : st.status === 'done' ? t('indexDone', { total: st.total }) : t('indexFailed', { error: st.error ?? '' })}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => save.mutate()}>{t('save')}</Button>
        <Button variant="secondary" disabled={busy || rebuild.isPending} onClick={() => rebuild.mutate()}>{t('rebuildIndex')}</Button>
      </div>
    </Card>
  );
}

function RecordTypesTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const key = qk(getTenant(), 'metadata', 'record-types', object.id);
  const qc = useQueryClient();
  const types = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: { id: string; apiName: string; label: string }[] }>(`/metadata/objects/${object.id}/record-types`)).data });
  const [n, setN] = useState({ apiName: '', label: '' });
  const create = useMutation({ mutationFn: () => api.post(`/metadata/objects/${object.id}/record-types`, n), onSuccess: () => { setN({ apiName: '', label: '' }); void qc.invalidateQueries({ queryKey: key }); } });
  return (
    <div className="flex flex-col gap-4">
      <Card className="divide-y divide-border p-0">{(types.data ?? []).map((x) => <div key={x.id} className="px-4 py-2">{x.label} <span className="text-fg-muted">({x.apiName})</span></div>)}</Card>
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('newType')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('apiName')}>{(id) => <Input id={id} value={n.apiName} onChange={(e) => setN({ ...n, apiName: e.target.value })} />}</Field>
          <Field label={t('label')}>{(id) => <Input id={id} value={n.label} onChange={(e) => setN({ ...n, label: e.target.value })} />}</Field>
        </div>
        {create.error ? <Banner tone="danger">{errText(create.error)}</Banner> : null}
        <div><Button variant="primary" disabled={!n.apiName || !n.label} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </Card>
    </div>
  );
}

type TabKey = 'fields' | 'relationships' | 'rules' | 'duplicates' | 'search' | 'indexes' | 'translations' | 'types' | 'settings';

export function ObjectAdminPage({ objectId }: { objectId: string }) {
  const t = useTranslations('dataModel');
  const o = useTranslations('dataSettings.object');
  const locale = useLocale();
  const objects = useAdminObjects();
  const stats = useObjectStats();
  const profile = useMyProfile();
  const canEdit = profile.data?.permissionFlags.includes('DATA_MODEL') ?? false;
  const { tenant } = useParams<{ tenant: string }>();
  const [tab, setTab] = useState<TabKey>('fields');
  const [drawer, setDrawer] = useState(false);
  const [rollup, setRollup] = useState(false);
  const object = objects.data?.find((x) => x.id === objectId);
  const rules = useQuery({
    queryKey: qk(getTenant(), 'metadata', 'rules', objectId),
    enabled: !!object,
    queryFn: async () => (await api.get<{ data: Rule[] }>(`/metadata/objects/${objectId}/validation-rules`)).data,
  });
  const types = useQuery({
    queryKey: qk(getTenant(), 'metadata', 'record-types', objectId),
    enabled: !!object,
    queryFn: async () => (await api.get<{ data: { id: string }[] }>(`/metadata/objects/${objectId}/record-types`)).data,
  });
  if (objects.isLoading) return <div className="p-6"><Skeleton className="h-40 w-full" /></div>;
  if (!object) return <div className="p-6"><Banner tone="danger">{t('loadError')}</Banner></div>;
  const all = objects.data ?? [];
  const shown = object.fields.filter((f) => (f.isActive || f.isCustom) && !f.isSystem).length;
  const relations = object.fields.filter((f) => f.isActive && f.type === 'RELATION').length;
  const records = stats.data?.[object.id];
  const count = (n: number | undefined) => (n ? n : undefined);

  return (
    <SettingsPage
      wide
      title={object.labelPlural}
      description={o('lead', { plural: object.labelPlural.toLowerCase() })}
      crumbs={[{ label: o('dataModel'), href: `/${tenant}/settings/data-model` }]}
      actions={
        <>
          <Link href={`/${tenant}/settings/layout`} className={relBtn}>{t('pageLayouts')}</Link>
          {canEdit ? <button type="button" className={relPrimary} onClick={() => setDrawer(true)}><PlusIcon size={16} />{t('newField')}</button> : null}
        </>
      }
    >
      <div className="-mt-1 flex flex-wrap items-center gap-3 text-[13px] text-slate">
        <Pill tone={object.isCustom ? 'jade' : 'neutral'}>{object.isCustom ? t('custom') : t('standard')}</Pill>
        <span>
          {o('apiName')} <span className="font-mono text-[12px] text-slate-strong">{object.apiName}</span>
          {typeof records === 'number' ? <> · {o('records', { n: fmt(records, locale) })}</> : null}
        </span>
      </div>
      <RelayTabs
        label={o('tabs')}
        value={tab}
        onChange={(k) => setTab(k as TabKey)}
        tabs={[
          { key: 'fields', label: t('fields'), count: shown },
          { key: 'relationships', label: t('relationships'), count: count(relations) },
          { key: 'rules', label: t('rules'), count: count(rules.data?.length) },
          { key: 'duplicates', label: t('duplicates') },
          { key: 'search', label: t('searchFields') },
          { key: 'indexes', label: t('indexes.tab') },
          { key: 'translations', label: t('translations') },
          { key: 'types', label: t('recordTypes'), count: count(types.data?.length) },
          { key: 'settings', label: t('objectSettings.tab') },
        ]}
      />
      <div role="tabpanel">
        {tab === 'fields' ? <FieldsTab object={object} allObjects={all} /> : null}
        {tab === 'relationships' ? <RelationshipsTab object={object} allObjects={all} /> : null}
        {tab === 'rules' ? <RulesTab object={object} /> : null}
        {tab === 'duplicates' ? <DuplicatesTab object={object} /> : null}
        {tab === 'search' ? <SearchTab object={object} /> : null}
        {tab === 'indexes' ? <IndexesTab object={object} /> : null}
        {tab === 'translations' ? <TranslationsTab object={object} /> : null}
        {tab === 'types' ? <RecordTypesTab object={object} /> : null}
        {tab === 'settings' ? <ObjectSettingsTab object={object} /> : null}
      </div>
      <NewFieldSheet object={object} allObjects={all} open={drawer} onClose={() => setDrawer(false)} onRollup={() => setRollup(true)} />
      {rollup ? <RollupDialog object={object} allObjects={all} onClose={() => setRollup(false)} /> : null}
    </SettingsPage>
  );
}
