'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Banner, Button, ChevronRightIcon, CloseIcon, Dialog, DropdownMenu, LineItemsIcon, MoreIcon, MultiSelect, PlusIcon, Skeleton, Switch, WarningIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import type { FieldMetadata, ListResponse } from '@/lib/contracts';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useMembers } from '@/features/activities/api';
import { useObjectMeta } from '@/features/objects/use-object';
import { Initials, Meter, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { AsideCard, AttentionBar, Labelled, LabelledSelect, YouInput, fieldCls } from '@/features/settings/you-ui';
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

export type Condition = { field: string; op: 'eq' | 'in' | 'gte' | 'contains'; value: string };
const OPS: Condition['op'][] = ['eq', 'in', 'gte', 'contains'];

/** Conditions as the filter the API stores: `{ source: { eq: "WEB" }, fleetSize: { gte: 50 } }`. Empty conditions are dropped. */
export function conditionsToCriteria(list: Condition[], numeric: (field: string) => boolean = () => false): Record<string, unknown> | null {
  const out: Record<string, Record<string, unknown>> = {};
  for (const c of list) {
    const v = c.value.trim();
    if (!c.field || !v) continue;
    const value: unknown = c.op === 'in' ? v.split(',').map((x) => x.trim()).filter(Boolean) : numeric(c.field) && c.op !== 'contains' && !Number.isNaN(Number(v)) ? Number(v) : v;
    (out[c.field] ??= {})[c.op] = value;
  }
  return Object.keys(out).length ? out : null;
}

/** The reverse: a flat filter back into rows. Returns null for filters the builder cannot show (and/or/not, other operators). */
export function criteriaToConditions(criteria: Record<string, unknown> | null): Condition[] | null {
  if (!criteria) return [];
  const out: Condition[] = [];
  for (const [field, ops] of Object.entries(criteria)) {
    if (field === 'and' || field === 'or' || field === 'not' || !ops || typeof ops !== 'object') return null;
    for (const [op, v] of Object.entries(ops as Record<string, unknown>)) {
      if (!OPS.includes(op as Condition['op'])) return null;
      out.push({ field, op: op as Condition['op'], value: Array.isArray(v) ? v.join(', ') : String(v) });
    }
  }
  return out;
}

function useRules() {
  return useQuery({
    queryKey: qk(getTenant(), 'sales', 'rules'),
    queryFn: async () => (await api.get<ListResponse<AssignmentRule>>('/records/leadAssignmentRule', { query: { sort: 'position:asc,createdAt:asc', limit: 200 } })).data,
  });
}

type Summary = { unassigned: number; unassignedSince: string | null; owners: { memberId: string; open: number }[] };
type Preview = { matched: false } | { matched: true; ruleId: string; ruleName: string; position: number; ownerId: string };

/** Sentence for the conditions: "Source is WEB and Fleet size is 50 or more". */
export function conditionSentence(list: Condition[], labelOf: (f: string) => string, t: (k: string, v?: Record<string, string>) => string): string {
  return list.map((c) => t(`ops.${c.op}`, { field: labelOf(c.field), value: c.value })).join(` ${t('and')} `);
}

function RuleDialog({ rule, fields, onClose, onSaved }: { rule: AssignmentRule | null; fields: FieldMetadata[]; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('dataSettings.assignment');
  const members = useMembers();
  const initial = rule ? criteriaToConditions(rule.criteria) : [];
  const [name, setName] = useState(rule?.name ?? '');
  const [method, setMethod] = useState<(typeof METHODS)[number]>(rule?.method ?? 'ROUND_ROBIN');
  const [memberIds, setMemberIds] = useState<string[]>(rule?.config?.memberIds ?? []);
  const [skill, setSkill] = useState(rule?.config?.skill ?? '');
  const [advanced, setAdvanced] = useState(initial === null);
  const [conds, setConds] = useState<Condition[]>(initial ?? []);
  const [json, setJson] = useState(rule?.criteria ? JSON.stringify(rule.criteria) : '');
  const isNum = (f: string) => ['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(fields.find((x) => x.apiName === f)?.type ?? '');
  const parsed = advanced ? parseCriteria(json) : { ok: true as const, value: conditionsToCriteria(conds, isNum) };
  const needsMembers = method === 'ROUND_ROBIN' || method === 'LOAD_BALANCED';
  const valid = !!name.trim() && parsed.ok && (!needsMembers || memberIds.length > 0) && (method !== 'SKILL' || !!skill.trim());
  const usable = fields.filter((f) => f.isActive !== false && !['id', 'ownerId', 'createdAt', 'updatedAt', 'deletedAt', 'position'].includes(f.apiName));
  const body = () => ({
    name: name.trim(), method, criteria: parsed.ok ? parsed.value : null,
    config: method === 'SKILL' ? { skill: skill.trim(), ...(memberIds.length ? { memberIds } : {}) } : method === 'TERRITORY' ? { ...(memberIds.length ? { memberIds } : {}) } : { memberIds },
  });
  const save = useMutation({
    mutationFn: () => (rule ? api.patch(`/records/leadAssignmentRule/${rule.id}`, body()) : api.post('/records/leadAssignmentRule', body())),
    onSuccess: () => { onSaved(); onClose(); },
    onError: (e) => notify.error(e),
  });
  const setCond = (i: number, p: Partial<Condition>) => setConds((l) => l.map((c, j) => (j === i ? { ...c, ...p } : c)));
  return (
    <Dialog
      open size="lg" onOpenChange={(o) => !o && onClose()} title={rule ? t('editRule') : t('newRule')} description={t('ruleHint')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>{rule ? t('saveRule') : t('add')}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Labelled label={t('name')}>{(id) => <YouInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Labelled>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">{t('when')}</span>
          {advanced ? (
            <Labelled label={t('criteria')} hint={t('criteriaHint')} error={parsed.ok ? undefined : t('criteriaInvalid')}>
              {(id) => <textarea id={id} rows={3} value={json} placeholder='{"source":{"eq":"WEB"}}' onChange={(e) => setJson(e.target.value)} className={cn(fieldCls, '!h-auto py-2 font-mono')} />}
            </Labelled>
          ) : (
            <>
              {conds.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('everyLead')}</p> : null}
              {conds.map((c, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_130px_minmax(0,1fr)_32px] items-center gap-2 max-sm:grid-cols-1">
                  <select aria-label={t('field')} value={c.field} onChange={(e) => setCond(i, { field: e.target.value })} className={fieldCls}>
                    <option value="">{t('pickField')}</option>
                    {usable.map((f) => <option key={f.apiName} value={f.apiName}>{f.label}</option>)}
                  </select>
                  <select aria-label={t('operator')} value={c.op} onChange={(e) => setCond(i, { op: e.target.value as Condition['op'] })} className={fieldCls}>
                    {OPS.map((o) => <option key={o} value={o}>{t(`opNames.${o}`)}</option>)}
                  </select>
                  <input aria-label={t('value')} value={c.value} placeholder={c.op === 'in' ? t('listHint') : ''} onChange={(e) => setCond(i, { value: e.target.value })} className={fieldCls} />
                  <button type="button" aria-label={t('removeCondition')} onClick={() => setConds(conds.filter((_, j) => j !== i))} className="flex size-8 items-center justify-center rounded-[8px] text-slate hover:bg-seg-track"><CloseIcon size={12} /></button>
                </div>
              ))}
              <button type="button" onClick={() => setConds([...conds, { field: 'source', op: 'eq', value: '' }])} className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-jade-link hover:underline"><PlusIcon size={12} />{t('addCondition')}</button>
            </>
          )}
          <button type="button" onClick={() => { if (advanced) { const back = parseCriteria(json); const c = back.ok ? criteriaToConditions(back.value) : null; if (c) { setConds(c); setAdvanced(false); } } else { setJson(parsed.ok && parsed.value ? JSON.stringify(parsed.value) : ''); setAdvanced(true); } }} className="self-start text-[12px] text-slate hover:text-ink hover:underline">{advanced ? t('useBuilder') : t('editJson')}</button>
        </div>
        <LabelledSelect label={t('method')} value={method} onValueChange={(v) => setMethod(v as typeof method)} options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} />
        {method === 'SKILL' ? <Labelled label={t('skill')}>{(id) => <YouInput id={id} value={skill} onChange={(e) => setSkill(e.target.value)} />}</Labelled> : null}
        {method !== 'TERRITORY' ? (
          <Labelled label={t('members')} hint={method === 'SKILL' ? t('membersOptional') : undefined}>
            {() => <MultiSelect aria-label={t('members')} value={memberIds} onValueChange={setMemberIds} options={(members.data ?? []).map((m) => ({ value: m.id, label: m.name || m.email }))} placeholder={t('pickMembers')} />}
          </Labelled>
        ) : null}
      </div>
    </Dialog>
  );
}

function ConvertMappings({ lead }: { lead: FieldMetadata[] }) {
  const t = useTranslations('dataSettings.assignment');
  const qc = useQueryClient();
  const person = useObjectMeta('person');
  const company = useObjectMeta('company');
  const deal = useObjectMeta('opportunity');
  const targets: Record<string, { label: string; fields: FieldMetadata[] }> = {
    person: { label: t('targets.person'), fields: person.data?.fields ?? [] },
    company: { label: t('targets.company'), fields: company.data?.fields ?? [] },
    opportunity: { label: t('targets.opportunity'), fields: deal.data?.fields ?? [] },
  };
  const q = useQuery({ queryKey: qk(getTenant(), 'sales', 'mappings'), queryFn: async () => (await api.get<ListResponse<FieldMapping>>('/records/leadFieldMapping', { query: { limit: 200 } })).data });
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ sourceField: '', targetObject: 'person', targetField: '' });
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales', 'mappings') });
  const add = useMutation({ mutationFn: () => api.post('/records/leadFieldMapping', draft), onSuccess: () => { setDraft({ ...draft, sourceField: '', targetField: '' }); setAdding(false); refresh(); }, onError: (e) => notify.error(e) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/records/leadFieldMapping/${id}?hard=true`), onSuccess: refresh, onError: (e) => notify.error(e) });
  const labelIn = (list: FieldMetadata[], api: string) => list.find((f) => f.apiName === api)?.label ?? api;
  const pick = (list: FieldMetadata[]) => list.filter((f) => f.isActive !== false && !['id', 'createdAt', 'updatedAt', 'deletedAt', 'position'].includes(f.apiName)).map((f) => ({ value: f.apiName, label: f.label }));
  return (
    <SettingsCard>
      <section className="flex flex-col gap-1 p-6 pb-2">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="m-0 text-[16px] font-semibold">{t('mapping.title')}</h2>
            <p className="m-0 text-[13px] text-slate">{t('mapping.intro')}</p>
          </div>
          <button type="button" onClick={() => setAdding(!adding)} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[13px] font-medium text-slate-strong hover:bg-seg-track"><PlusIcon size={14} />{t('mapping.add')}</button>
        </div>
      </section>
      <div className="px-6 pb-4">
        {adding ? (
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3 border-t border-divider py-3 max-md:grid-cols-1">
            <LabelledSelect label={t('mapping.source')} value={draft.sourceField} onValueChange={(v) => setDraft({ ...draft, sourceField: v })} options={pick(lead)} />
            <LabelledSelect label={t('mapping.targetObject')} value={draft.targetObject} onValueChange={(v) => setDraft({ ...draft, targetObject: v, targetField: '' })} options={Object.entries(targets).map(([value, x]) => ({ value, label: x.label }))} />
            <LabelledSelect label={t('mapping.targetField')} value={draft.targetField} onValueChange={(v) => setDraft({ ...draft, targetField: v })} options={pick(targets[draft.targetObject]?.fields ?? [])} />
            <Button variant="primary" disabled={!draft.sourceField || !draft.targetField || add.isPending} onClick={() => add.mutate()}>{t('mapping.save')}</Button>
          </div>
        ) : null}
        {(q.data ?? []).map((m) => (
          <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_16px_minmax(0,1fr)_32px] items-center gap-3 border-t border-divider py-3 text-[14px]">
            <span>{labelIn(lead, m.sourceField)}</span>
            <ChevronRightIcon size={14} className="text-slate" aria-hidden />
            <span className="text-slate-strong"><span className="text-jade-text">{targets[m.targetObject]?.label ?? m.targetObject}</span> · {labelIn(targets[m.targetObject]?.fields ?? [], m.targetField)}</span>
            <button type="button" aria-label={t('mapping.remove', { name: labelIn(lead, m.sourceField) })} onClick={() => del.mutate(m.id)} className="flex size-8 items-center justify-center rounded-[8px] text-slate hover:bg-seg-track"><CloseIcon size={12} /></button>
          </div>
        ))}
        {q.data?.length === 0 && !adding ? <p className="m-0 border-t border-divider py-4 text-[13px] text-slate">{t('mapping.none')}</p> : null}
      </div>
    </SettingsCard>
  );
}

/** Settings > Lead assignment: ordered rules (first match wins), a dry run, the load per rep, and the lead-conversion field mapping. */
export function AssignmentAdminPage() {
  const t = useTranslations('dataSettings.assignment');
  const locale = useLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('SALES_ADMIN') ?? false;
  const rules = useRules();
  const members = useMembers();
  const lead = useObjectMeta('lead');
  const leadFields = useMemo(() => lead.data?.fields ?? [], [lead.data]);
  const summary = useQuery({ queryKey: qk(getTenant(), 'sales', 'assign-summary'), enabled: isAdmin, queryFn: async () => (await api.get<{ data: Summary }>('/leads/assign/summary')).data });
  const [dialog, setDialog] = useState<{ rule: AssignmentRule | null } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: qk(getTenant(), 'sales') }); };
  const patch = useMutation({ mutationFn: (v: { id: string; body: unknown }) => api.patch(`/records/leadAssignmentRule/${v.id}`, v.body), onSuccess: refresh, onError: (e) => notify.error(e) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`/records/leadAssignmentRule/${id}?hard=true`), onSuccess: refresh, onError: (e) => notify.error(e) });
  const rerun = useMutation({ mutationFn: () => sales.rerun(), onSuccess: (r) => { notify.success(t('rerunDone', { assigned: r.assigned, considered: r.considered })); refresh(); }, onError: (e) => notify.error(e) });

  const nameOf = (id: string) => members.data?.find((m) => m.id === id)?.name || members.data?.find((m) => m.id === id)?.email || t('someone');
  const labelOf = (f: string) => leadFields.find((x) => x.apiName === f)?.label ?? f;
  const optionLabel = (f: string, v: string) => leadFields.find((x) => x.apiName === f)?.options?.find((o) => o.value === v)?.label ?? v;
  const list = rules.data ?? [];

  // Swap positions with the neighbour; positions are only an order, so renumbering the whole list keeps it stable.
  const reorder = async (from: number, to: number) => {
    if (to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    next.splice(to, 0, next.splice(from, 1)[0]!);
    await Promise.all(next.map((r, idx) => (r.position === idx ? null : api.patch(`/records/leadAssignmentRule/${r.id}`, { position: idx }))));
    refresh();
  };

  const sentence = (r: AssignmentRule) => {
    const conds = criteriaToConditions(r.criteria);
    if (conds === null) return t('customFilter');
    if (conds.length === 0) return t('always');
    return conditionSentence(conds.map((c) => ({ ...c, value: c.op === 'in' ? c.value.split(',').map((x) => optionLabel(c.field, x.trim())).join(', ') : optionLabel(c.field, c.value) })), labelOf, ((k: string, v?: Record<string, string>) => t(k, v)) as never);
  };
  const who = (r: AssignmentRule) => {
    const ids = r.config?.memberIds ?? [];
    const names = ids.map(nameOf);
    const group = names.length > 2 ? t('nReps', { n: names.length }) : names.join(', ');
    if (r.method === 'TERRITORY') return t('whoTerritory');
    if (r.method === 'SKILL') return t('whoSkill', { skill: r.config?.skill ?? '' });
    return group || t('nobody');
  };
  const how = (r: AssignmentRule) => t(`how.${r.method}`);

  return (
    <SettingsPage
      wide title={t('title')} description={t('intro')}
      actions={isAdmin || profile.isPending ? <button type="button" className={relPrimary} onClick={() => setDialog({ rule: null })}><PlusIcon size={16} />{t('newRule')}</button> : undefined}
      aside={
        <>
          <TryLead rules={list} fields={leadFields} nameOf={nameOf} />
        </>
      }
    >
      {summary.data && summary.data.unassigned > 0 ? (
        <AttentionBar
          icon={<WarningIcon size={16} />}
          action={<button type="button" className={cn(relBtn, '!h-8')} disabled={rerun.isPending} onClick={() => rerun.mutate()}>{t('assignNow')}</button>}
        >
          <b className="font-semibold">{t('unassigned', { n: summary.data.unassigned })}</b>{' '}
          <span className="text-slate-strong">{summary.data.unassignedSince ? t('unassignedSince', { date: userDateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(summary.data.unassignedSince)) }) : ''}</span>
        </AttentionBar>
      ) : null}

      <SettingsCard>
        <section className="flex items-center gap-3 p-5 pb-4">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="m-0 text-[16px] font-semibold">{t('rules')}</h2>
            <p className="m-0 text-[13px] text-slate">{t('rulesHint')}</p>
          </div>
          <button type="button" className={cn(relBtn, '!h-8')} onClick={() => setDialog({ rule: null })}><PlusIcon size={14} />{t('newRule')}</button>
        </section>
        {rules.isLoading ? <Skeleton className="m-5 h-24" /> : list.length === 0 ? <p className="m-0 border-t border-divider px-5 py-8 text-center text-[13px] text-slate">{t('empty')}</p> : (
          <ol className="m-0 list-none p-0" data-testid="rule-list">
            {list.map((r, i) => (
              <li
                key={r.id} draggable onDragStart={() => setDragFrom(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragFrom !== null) void reorder(dragFrom, i); setDragFrom(null); }}
                className={cn('grid grid-cols-[16px_28px_minmax(0,1fr)_auto_auto] items-center gap-3 border-t border-divider px-5 py-4 max-sm:grid-cols-[28px_minmax(0,1fr)_auto_auto]', !r.isActive && 'opacity-60')}
              >
                <LineItemsIcon size={14} aria-hidden className="text-text-disabled max-sm:hidden" />
                <span className="flex size-7 items-center justify-center rounded-full bg-seg-track text-[13px] font-semibold tabular-nums">{i + 1}</span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-semibold">{r.name}</span>
                  <span className="text-[13px] leading-normal text-slate-strong">{t('when')} {sentence(r)} → {t('giveTo')} <b className="font-semibold text-ink">{who(r)}</b> · {how(r)}</span>
                </div>
                <Switch checked={r.isActive} onCheckedChange={(v) => patch.mutate({ id: r.id, body: { isActive: v } })} aria-label={t('active', { name: r.name })} />
                <DropdownMenu
                  trigger={<button type="button" aria-label={t('ruleActions', { name: r.name })} className="flex size-8 items-center justify-center rounded-[10px] text-slate-strong hover:bg-seg-track"><MoreIcon size={16} /></button>}
                  items={[
                    { label: t('edit'), onSelect: () => setDialog({ rule: r }) },
                    { label: t('moveUp'), disabled: i === 0, onSelect: () => void reorder(i, i - 1) },
                    { label: t('moveDown'), disabled: i === list.length - 1, onSelect: () => void reorder(i, i + 1) },
                    { label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('deleteTitle', { name: r.name }), description: t('deleteBody'), confirmLabel: t('delete'), danger: true })) del.mutate(r.id); } },
                  ]}
                />
              </li>
            ))}
            <li className="flex items-center gap-3 border-t border-divider bg-surface-sunken px-5 py-4 text-[14px]">
              <span className="flex size-7 items-center justify-center rounded-full bg-surface text-slate shadow-[inset_0_0_0_1px_var(--k-ring)]"><ChevronRightIcon size={12} /></span>
              <span><b className="font-semibold">{t('everyoneElse')}</b> <span className="text-slate-strong">→ {t('everyoneElseTo')}</span></span>
            </li>
          </ol>
        )}
      </SettingsCard>

      <Load rules={list} summary={summary.data} nameOf={nameOf} />
      <ConvertMappings lead={leadFields} />
      {rules.error ? <Banner tone="danger">{t('loadError')}</Banner> : null}
      {dialog ? <RuleDialog rule={dialog.rule} fields={leadFields} onClose={() => setDialog(null)} onSaved={refresh} /> : null}
    </SettingsPage>
  );
}

/** Open leads each rep in the rules holds right now. */
function Load({ rules, summary, nameOf }: { rules: AssignmentRule[]; summary?: Summary; nameOf: (id: string) => string }) {
  const t = useTranslations('dataSettings.assignment');
  if (!summary) return null;
  const inRules = [...new Set(rules.filter((r) => r.isActive).flatMap((r) => r.config?.memberIds ?? []))];
  if (!inRules.length) return null;
  const open = (id: string) => summary.owners.find((o) => o.memberId === id)?.open ?? 0;
  const max = Math.max(1, ...inRules.map(open));
  return (
    <SettingsCard>
      <section className="flex flex-col gap-3 p-6">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-[16px] font-semibold">{t('load.title')}</h2>
          <p className="m-0 text-[13px] text-slate">{t('load.hint')}</p>
        </div>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {inRules.map((id) => (
            <li key={id} className="grid grid-cols-[180px_minmax(0,1fr)_32px] items-center gap-3 text-[14px] max-sm:grid-cols-[120px_minmax(0,1fr)_32px]">
              <span className="flex min-w-0 items-center gap-2"><Initials name={nameOf(id)} /><span className="truncate">{nameOf(id)}</span></span>
              <Meter pct={(open(id) / max) * 100} tone="bg-jade" height={12} />
              <span className="text-right font-semibold tabular-nums">{open(id)}</span>
            </li>
          ))}
        </ul>
      </section>
    </SettingsCard>
  );
}

/** Dry run against the live rules: type a lead's values and see which rule fires and who gets it. Writes nothing. */
function TryLead({ rules, fields, nameOf }: { rules: AssignmentRule[]; fields: FieldMetadata[]; nameOf: (id: string) => string }) {
  const t = useTranslations('dataSettings.assignment');
  const used = useMemo(() => {
    const keys = rules.flatMap((r) => Object.keys(r.criteria ?? {})).filter((k) => !['and', 'or', 'not'].includes(k));
    return [...new Set(['source', ...keys])].slice(0, 4);
  }, [rules]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Preview | null>(null);
  const body = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const k of used) {
      const v = values[k];
      if (v === undefined || v === '') continue;
      const type = fields.find((f) => f.apiName === k)?.type;
      out[k] = ['NUMBER', 'NUMERIC', 'CURRENCY', 'RATING'].includes(type ?? '') && !Number.isNaN(Number(v)) ? Number(v) : v;
    }
    return out;
  }, [used, values, fields]);
  const run = useMutation({ mutationFn: async (b: Record<string, unknown>) => (await api.post<{ data: Preview }>('/leads/assign/preview', { values: b })).data, onSuccess: setResult, onError: () => setResult(null) });
  const key = JSON.stringify(body);
  useEffect(() => {
    if (!Object.keys(body).length) { setResult(null); return; }
    const h = setTimeout(() => run.mutate(body), 400);
    return () => clearTimeout(h);
  }, [key]);
  const rank = result?.matched ? rules.findIndex((r) => r.id === result.ruleId) + 1 : 0;
  return (
    <AsideCard title={t('try.title')}>
      {used.map((k) => {
        const f = fields.find((x) => x.apiName === k);
        const label = f?.label ?? k;
        return f?.options?.length ? (
          <LabelledSelect key={k} label={label} value={values[k] ?? ''} onValueChange={(v) => setValues({ ...values, [k]: v })} options={f.options.map((o) => ({ value: o.value, label: o.label }))} />
        ) : (
          <Labelled key={k} label={label}>{(id) => <YouInput id={id} value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />}</Labelled>
        );
      })}
      <p className="m-0 text-[12px] text-slate">{t('try.hint')}</p>
      {result ? (
        result.matched ? (
          <div role="status" className="flex flex-col gap-1 rounded-card bg-jade-tint p-4 text-[13px] leading-normal text-ink">
            <b className="font-semibold text-jade-text">{t('try.matches', { n: rank || result.position, name: result.ruleName })}</b>
            <span>{t('try.goesTo', { name: nameOf(result.ownerId) })}</span>
          </div>
        ) : (
          <div role="status" className="rounded-card bg-surface-sunken p-4 text-[13px] leading-normal text-slate-strong">{t('try.none')}</div>
        )
      ) : null}
    </AsideCard>
  );
}
