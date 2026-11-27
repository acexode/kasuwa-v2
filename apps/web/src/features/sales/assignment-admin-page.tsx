'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, MultiSelect, Select, Skeleton, Switch, Tag, Textarea } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { notify } from '@/shell/notify';
import { useMembers } from '@/features/activities/api';
import { sales, type AssignmentRule, type FieldMapping } from './api';

const METHODS = ['ROUND_ROBIN', 'LOAD_BALANCED', 'TERRITORY', 'SKILL'] as const;

/** Parses the criteria box. Empty means "match every lead"; invalid JSON is an error the form shows instead of saving. */
export function parseCriteria(text: string): { ok: true; value: Record<string, unknown> | null } | { ok: false } {
  const s = text.trim();
  if (!s) return { ok: true, value: null };
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? { ok: true, value: v as Record<string, unknown> } : { ok: false };
  } catch {
    return { ok: false };
  }
}

function useRules() {
  return useQuery({
    queryKey: qk(getTenant(), 'sales', 'rules'),
    queryFn: async () => (await api.get<ListResponse<AssignmentRule>>('/records/leadAssignmentRule', { query: { sort: 'position:asc,createdAt:asc', limit: 200 } })).data,
  });
}

function RuleForm({ onSaved }: { onSaved: () => void }) {
  const t = useTranslations('sales.assignment');
  const members = useMembers();
  const [name, setName] = useState('');
  const [method, setMethod] = useState<(typeof METHODS)[number]>('ROUND_ROBIN');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [skill, setSkill] = useState('');
  const [criteria, setCriteria] = useState('');
  const parsed = parseCriteria(criteria);
  const needsMembers = method === 'ROUND_ROBIN' || method === 'LOAD_BALANCED';
  const valid = !!name.trim() && parsed.ok && (!needsMembers || memberIds.length > 0) && (method !== 'SKILL' || !!skill.trim());
  const create = useMutation({
    mutationFn: () => api.post('/records/leadAssignmentRule', {
      name: name.trim(), method, criteria: parsed.ok ? parsed.value : null,
      config: method === 'SKILL' ? { skill: skill.trim(), ...(memberIds.length ? { memberIds } : {}) } : { memberIds },
    }),
    onSuccess: () => { setName(''); setMemberIds([]); setSkill(''); setCriteria(''); onSaved(); },
    onError: (e) => notify.error(e),
  });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('newRule')}</h2>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('method')}>{(id) => <Select id={id} value={method} onValueChange={(v) => setMethod(v as typeof method)} options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />}</Field>
        {method === 'SKILL' && <Field label={t('skill')}>{(id) => <Input id={id} value={skill} onChange={(e) => setSkill(e.target.value)} />}</Field>}
        {method !== 'TERRITORY' && (
          <Field label={t('members')} hint={method === 'SKILL' ? t('membersOptional') : undefined} className="col-span-2">
            {() => <MultiSelect value={memberIds} onValueChange={setMemberIds} options={(members.data ?? []).map((m) => ({ value: m.id, label: m.name || m.email }))} placeholder={t('pickMembers')} />}
          </Field>
        )}
        <Field label={t('criteria')} hint={t('criteriaHint')} error={parsed.ok ? undefined : t('criteriaInvalid')} className="col-span-2">
          {(id) => <Textarea id={id} rows={2} value={criteria} placeholder='{"source":{"eq":"WEB"}}' onChange={(e) => setCriteria(e.target.value)} />}
        </Field>
      </div>
      <div><Button variant="primary" disabled={!valid || create.isPending} onClick={() => create.mutate()}>{t('add')}</Button></div>
    </Card>
  );
}

function Mappings() {
  const t = useTranslations('sales.mapping');
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: qk(getTenant(), 'sales', 'mappings'),
    queryFn: async () => (await api.get<ListResponse<FieldMapping>>('/records/leadFieldMapping', { query: { limit: 200 } })).data,
  });
  const [draft, setDraft] = useState({ sourceField: '', targetObject: 'person', targetField: '' });
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales', 'mappings') });
  const add = useMutation({ mutationFn: () => api.post('/records/leadFieldMapping', draft), onSuccess: () => { setDraft({ ...draft, sourceField: '', targetField: '' }); refresh(); }, onError: (e) => notify.error(e) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/records/leadFieldMapping/${id}?hard=true`), onSuccess: refresh, onError: (e) => notify.error(e) });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('title')}</h2>
      <p className="text-sm text-fg-muted">{t('intro')}</p>
      <ul className="flex flex-col gap-1">
        {q.data?.map((m) => (
          <li key={m.id} className="flex items-center gap-2 text-sm"><code>{m.sourceField}</code> → <Tag color="blue">{m.targetObject}</Tag> <code>{m.targetField}</code>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => del.mutate(m.id)}>{t('remove')}</Button></li>
        ))}
      </ul>
      <div className="grid grid-cols-4 items-end gap-2">
        <Field label={t('source')}>{(id) => <Input id={id} value={draft.sourceField} onChange={(e) => setDraft({ ...draft, sourceField: e.target.value })} />}</Field>
        <Field label={t('targetObject')}>{(id) => <Select id={id} value={draft.targetObject} onValueChange={(v) => setDraft({ ...draft, targetObject: v })} options={[{ value: 'person', label: t('contact') }, { value: 'company', label: t('account') }, { value: 'opportunity', label: t('opportunity') }]} />}</Field>
        <Field label={t('targetField')}>{(id) => <Input id={id} value={draft.targetField} onChange={(e) => setDraft({ ...draft, targetField: e.target.value })} />}</Field>
        <Button variant="secondary" disabled={!draft.sourceField || !draft.targetField || add.isPending} onClick={() => add.mutate()}>{t('add')}</Button>
      </div>
    </Card>
  );
}

/** Settings > Lead assignment: ordered rules (first match wins), re-run on demand, and the lead-conversion field mapping. */
export function AssignmentAdminPage() {
  const t = useTranslations('sales.assignment');
  const qc = useQueryClient();
  const rules = useRules();
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales', 'rules') });
  const patch = useMutation({ mutationFn: (v: { id: string; body: unknown }) => api.patch(`/records/leadAssignmentRule/${v.id}`, v.body), onSuccess: refresh, onError: (e) => notify.error(e) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/records/leadAssignmentRule/${id}?hard=true`), onSuccess: refresh, onError: (e) => notify.error(e) });
  const rerun = useMutation({ mutationFn: () => sales.rerun(), onSuccess: (r) => notify.success(t('rerunDone', { assigned: r.assigned, considered: r.considered })), onError: (e) => notify.error(e) });

  // Swap positions with the neighbour; positions are only an order, so renumbering the whole list keeps it stable.
  const reorder = async (i: number, dir: -1 | 1) => {
    const list = [...(rules.data ?? [])];
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    await Promise.all(list.map((r, idx) => (r.position === idx ? null : api.patch(`/records/leadAssignmentRule/${r.id}`, { position: idx }))));
    refresh();
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Button className="ml-auto" variant="secondary" disabled={rerun.isPending} onClick={() => rerun.mutate()}>{t('rerun')}</Button>
      </div>
      <p className="text-fg-muted">{t('intro')}</p>
      {rules.isLoading ? <Skeleton className="h-24" /> : rules.data?.length === 0 ? <p className="text-sm text-fg-muted">{t('empty')}</p> : (
        <ol className="flex flex-col gap-2" data-testid="rule-list">
          {rules.data?.map((r, i) => (
            <li key={r.id}>
              <Card className="flex flex-wrap items-center gap-3">
                <span className="w-5 text-fg-muted">{i + 1}</span>
                <strong>{r.name}</strong>
                <Tag color="blue">{t(`methods.${r.method}`)}</Tag>
                {r.criteria && <code className="text-xs text-fg-muted">{JSON.stringify(r.criteria)}</code>}
                <span className="ml-auto flex items-center gap-1">
                  <Switch checked={r.isActive} onCheckedChange={(v) => patch.mutate({ id: r.id, body: { isActive: v } })} aria-label={t('active')} />
                  <Button size="sm" variant="ghost" aria-label={t('moveUp')} disabled={i === 0} onClick={() => void reorder(i, -1)}>↑</Button>
                  <Button size="sm" variant="ghost" aria-label={t('moveDown')} disabled={i === (rules.data?.length ?? 0) - 1} onClick={() => void reorder(i, 1)}>↓</Button>
                  <Button size="sm" variant="ghost" onClick={() => del.mutate(r.id)}>{t('delete')}</Button>
                </span>
              </Card>
            </li>
          ))}
        </ol>
      )}
      <RuleForm onSaved={refresh} />
      <Mappings />
    </div>
  );
}
