'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Breadcrumb, Button, Card, Field, Input, Select, Skeleton, Switch, Tabs, Tag, Textarea, toast } from '@kasuwa/ui';
import { ApiError, api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useAdminObjects, type AdminObject } from './objects-admin-page';

type Rule = { id: string; name: string; expression: string; errorMessage: string; errorField: string | null; isActive: boolean };

const FIELD_TYPES = ['TEXT', 'NUMBER', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATE_TIME', 'SELECT', 'MULTI_SELECT', 'RATING', 'CURRENCY', 'FORMULA'];

const useInvalidate = () => {
  const qc = useQueryClient();
  return (...parts: string[]) => qc.invalidateQueries({ queryKey: qk(getTenant(), ...parts) });
};
const errText = (e: unknown) => (e instanceof ApiError ? (e.detail ?? e.title) : undefined);

function FieldsTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const invalidate = useInvalidate();
  const [f, setF] = useState({ apiName: '', label: '', type: 'TEXT', expression: '', resultType: 'number' });
  const [check, setCheck] = useState<string | null>(null);
  const body = () => ({
    apiName: f.apiName, label: f.label, type: f.type,
    ...(f.type === 'FORMULA' ? { settings: { expression: f.expression, resultType: f.resultType } } : {}),
    ...(f.type === 'SELECT' || f.type === 'MULTI_SELECT' ? { options: [{ value: 'OPTION_1', label: 'Option 1' }] } : {}),
  });
  const add = useMutation({
    mutationFn: () => api.post(`/metadata/objects/${object.id}/fields`, body()),
    onSuccess: () => { void invalidate('metadata'); toast({ title: t('saved'), variant: 'success' }); },
  });
  // Live validation of the formula against this object.
  const validate = useMutation({
    mutationFn: () => api.post<{ data: { ok: boolean; type?: string; error?: { message: string } } }>(`/metadata/objects/${object.id}/formula/validate`, { expression: f.expression }),
    onSuccess: (r) => setCheck(r.data.ok ? `OK: ${r.data.type}` : (r.data.error?.message ?? 'Invalid')),
  });
  return (
    <div className="flex flex-col gap-4">
      <Card className="divide-y divide-border p-0">
        {object.fields.filter((x) => x.isActive).map((x) => (
          <div key={x.id} className="flex items-center justify-between px-4 py-2">
            <span>{x.label} <span className="text-fg-muted">({x.apiName})</span></span>
            <Tag color={x.type === 'FORMULA' ? 'teal' : 'gray'}>{x.type}</Tag>
          </div>
        ))}
      </Card>
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('addField')}</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('apiName')}>{(id) => <Input id={id} value={f.apiName} onChange={(e) => setF({ ...f, apiName: e.target.value })} />}</Field>
          <Field label={t('label')}>{(id) => <Input id={id} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />}</Field>
          <Field label={t('fieldType')}>{(id) => <Select id={id} value={f.type} onValueChange={(v) => setF({ ...f, type: v })} options={FIELD_TYPES.map((x) => ({ value: x, label: x }))} />}</Field>
        </div>
        {f.type === 'FORMULA' ? (
          <div className="flex flex-col gap-2">
            <Field label={t('formula')} hint={check ?? undefined}>{(id) => <Textarea id={id} value={f.expression} onChange={(e) => setF({ ...f, expression: e.target.value })} onBlur={() => f.expression && validate.mutate()} />}</Field>
            <Select value={f.resultType} onValueChange={(v) => setF({ ...f, resultType: v })} options={['number', 'text', 'boolean', 'date', 'datetime'].map((x) => ({ value: x, label: x }))} />
            <div><Button variant="secondary" onClick={() => validate.mutate()}>{t('formulaCheck')}</Button></div>
          </div>
        ) : null}
        {add.error ? <Banner tone="danger">{errText(add.error)}</Banner> : null}
        <div><Button variant="primary" disabled={!f.apiName || !f.label || add.isPending} onClick={() => add.mutate()}>{t('addField')}</Button></div>
      </Card>
    </div>
  );
}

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

function SearchTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const key = qk(getTenant(), 'metadata', 'search-config', object.id);
  const cfg = useQuery({ queryKey: key, queryFn: async () => (await api.get<{ data: { fields: string[] } }>(`/metadata/objects/${object.id}/search-config`)).data });
  const [text, setText] = useState<string | null>(null);
  const value = text ?? (cfg.data?.fields ?? []).join(', ');
  const save = useMutation({
    mutationFn: () => api.put(`/metadata/objects/${object.id}/search-config`, { fields: value.split(',').map((s) => s.trim()).filter(Boolean) }),
    onSuccess: () => toast({ title: t('saved'), variant: 'success' }),
  });
  return (
    <Card className="flex flex-col gap-3">
      <Field label={t('searchHint')}>{(id) => <Input id={id} value={value} onChange={(e) => setText(e.target.value)} />}</Field>
      {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
      <div><Button variant="primary" onClick={() => save.mutate()}>{t('save')}</Button></div>
    </Card>
  );
}

function TranslationsTab({ object }: { object: AdminObject }) {
  const t = useTranslations('dataModel');
  const [locale, setLocale] = useState('fr');
  const [singular, setSingular] = useState('');
  const [plural, setPlural] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.put('/metadata/translations', {
        locale,
        entries: [
          ...(singular ? [{ entityType: 'object', entityId: object.id, key: 'labelSingular', value: singular }] : []),
          ...(plural ? [{ entityType: 'object', entityId: object.id, key: 'labelPlural', value: plural }] : []),
        ],
      }),
    onSuccess: () => toast({ title: t('saved'), variant: 'success' }),
  });
  return (
    <Card className="flex flex-col gap-3">
      <p className="text-fg-muted">{t('translationHint')}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('locale')}>{(id) => <Input id={id} value={locale} onChange={(e) => setLocale(e.target.value)} />}</Field>
        <Field label={t('labelSingular')}>{(id) => <Input id={id} value={singular} onChange={(e) => setSingular(e.target.value)} />}</Field>
        <Field label={t('labelPlural')}>{(id) => <Input id={id} value={plural} onChange={(e) => setPlural(e.target.value)} />}</Field>
      </div>
      {save.error ? <Banner tone="danger">{errText(save.error)}</Banner> : null}
      <div><Button variant="primary" disabled={!singular && !plural} onClick={() => save.mutate()}>{t('save')}</Button></div>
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

export function ObjectAdminPage({ objectId }: { objectId: string }) {
  const t = useTranslations('dataModel');
  const objects = useAdminObjects();
  const object = objects.data?.find((o) => o.id === objectId);
  if (objects.isLoading) return <div className="p-6"><Skeleton className="h-40 w-full" /></div>;
  if (!object) return <div className="p-6"><Banner tone="danger">{t('loadError')}</Banner></div>;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><Breadcrumb items={[{ label: t('title') }, { label: object.labelPlural }]} /></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{object.labelPlural}</h1>
      <Tabs
        defaultValue="fields"
        items={[
          { value: 'fields', label: t('fields'), content: <FieldsTab object={object} /> },
          { value: 'rules', label: t('rules'), content: <RulesTab object={object} /> },
          { value: 'search', label: t('searchFields'), content: <SearchTab object={object} /> },
          { value: 'translations', label: t('translations'), content: <TranslationsTab object={object} /> },
          { value: 'types', label: t('recordTypes'), content: <RecordTypesTab object={object} /> },
        ]}
      />
    </div>
  );
}
