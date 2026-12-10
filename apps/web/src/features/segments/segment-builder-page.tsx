'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CloseIcon, ChevronDownIcon, ConversationsIcon, DownloadIcon, DropdownMenu, EmailIcon, PlusIcon, Select, SmsIcon, BroadcastsIcon, Skeleton, initials, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import type { FieldMetadata } from '@/lib/contracts';
import { useObjectMeta } from '@/features/objects/use-object';
import { MarketingNav } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction } from '@/features/marketing/hooks';
import { eyebrow as eyebrowCls } from '@/features/relay/detail-ui';
import { Crumbs, Pill, RelayPage, relBtn, relPrimary, relRowBtn } from '@/features/relay/relay-ui';
import { SegmentHistoryCard } from './segment-history-card';
import { buildRules, emptyBuilder, ENGAGEMENT_KINDS, NO_VALUE_OPS, OPS, parseRules, rowCount, rowDone, type BuilderState, type Group, type Op, type Row } from './rules';

type ChannelKey = 'whatsapp' | 'sms' | 'email';
type Reach = { total: number; sampled: boolean; channels: Record<ChannelKey, { reachable: number; reasons: Record<string, number> }> };
type SamplePerson = { id: string; name?: { firstName?: string; lastName?: string }; jobTitle?: string | null; city?: string | null; reach?: Record<ChannelKey, boolean> };
type Preview = { count: number; sample: SamplePerson[]; reach: Reach | null };
type SegmentRec = { id: string; name: string; description: string | null; objectType: string; mode: string; refreshMinutes: number; rules: unknown; memberCount: number; createdBy?: { name?: string } };
type UsedIn = { kind: 'journey' | 'broadcast'; id: string; name: string; status: string };

/** Field types the filter DSL can compare as plain values. */
const FILTERABLE = new Set(['TEXT', 'NUMBER', 'SELECT', 'BOOLEAN', 'DATE', 'DATE_TIME', 'RATING']);
const DAYS = [7, 14, 30, 60, 90, 180, 365];

const control = '!h-8 !w-auto !min-w-0 !gap-1 !rounded-[8px] !border-0 !bg-surface !px-2.5 !text-[14px] !font-medium !shadow-[inset_0_0_0_1px_var(--k-ring-control)]';
const chipBox = 'inline-flex h-8 items-center gap-1 rounded-[8px] bg-surface px-2.5 text-[14px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]';

/** Native select dressed as the design's plain connecting text ("is at least"). */
function Word({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="cursor-pointer appearance-none rounded-[6px] bg-transparent px-1 text-[14px] text-slate-strong outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus">
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function RowShell({ tag, children, onRemove, removeLabel }: { tag?: string; children: ReactNode; onRemove: () => void; removeLabel: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-surface-sunken px-3 py-2">
      {tag && <span className="w-24 text-[12px] font-semibold tracking-[0.06em] text-status-available-text uppercase">{tag}</span>}
      {children}
      <span className="flex-1" />
      <button type="button" aria-label={removeLabel} title={removeLabel} onClick={onRemove} className="flex size-7 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-focus"><CloseIcon size={18} aria-hidden /></button>
    </div>
  );
}

const Joiner = ({ children }: { children: ReactNode }) => <span className="ml-4 h-5 self-start rounded-[3px] bg-divider px-2 text-[12px] leading-5 font-semibold text-slate-strong">{children}</span>;

function useFieldOptions(object: 'person' | 'company' | 'opportunity') {
  const meta = useObjectMeta(object);
  return useMemo(() => (meta.data?.fields ?? []).filter((f) => FILTERABLE.has(f.type)), [meta.data]);
}

function ValueInput({ field, op, value, onChange, label }: { field: FieldMetadata | undefined; op: Op; value: string; onChange: (v: string) => void; label: string }) {
  if (NO_VALUE_OPS.includes(op)) return null;
  if (field?.type === 'SELECT' && field.options?.length && op !== 'in') return <Select aria-label={label} className={control} value={value || undefined} placeholder="—" onValueChange={onChange} options={field.options.map((o) => ({ value: o.value, label: o.label }))} />;
  if (field?.type === 'BOOLEAN') return <Select aria-label={label} className={control} value={value || undefined} placeholder="—" onValueChange={onChange} options={[{ value: 'true', label: 'true' }, { value: 'false', label: 'false' }]} />;
  return <input aria-label={label} value={value} size={Math.max(6, value.length + 2)} onChange={(e) => onChange(e.target.value)} className={cn(chipBox, 'outline-none focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]')} />;
}

function FieldRow({ row, onChange, onRemove, fields, tag }: { row: Extract<Row, { kind: 'contact' | 'related' }>; onChange: (r: Row) => void; onRemove: () => void; fields: FieldMetadata[]; tag?: string }) {
  const t = useTranslations('mktA.builder');
  const field = fields.find((f) => f.apiName === row.field);
  return (
    <RowShell tag={tag} onRemove={onRemove} removeLabel={t('removeCondition')}>
      <Select aria-label={t('field')} className={control} value={row.field || undefined} placeholder={t('pickField')} searchable={fields.length > 8} onValueChange={(v) => onChange({ ...row, field: v, value: '' })} options={fields.map((f) => ({ value: f.apiName, label: f.label }))} />
      <Word label={t('operator')} value={row.op} onChange={(op) => onChange({ ...row, op: op as Op })} options={OPS.map((o) => ({ value: o, label: t(`op.${o}`) }))} />
      <ValueInput field={field} op={row.op} value={row.value} label={t('value')} onChange={(value) => onChange({ ...row, value })} />
    </RowShell>
  );
}

function EngagementRow({ row, onChange, onRemove }: { row: Extract<Row, { kind: 'engagement' }>; onChange: (r: Row) => void; onRemove: () => void }) {
  const t = useTranslations('mktA.builder');
  const options = ENGAGEMENT_KINDS.flatMap((k) => [{ value: `has:${k}`, label: t(`event.has.${k}`) }, { value: `lacks:${k}`, label: t(`event.lacks.${k}`) }]);
  return (
    <RowShell tag={t('tag.engagement')} onRemove={onRemove} removeLabel={t('removeCondition')}>
      <Select aria-label={t('event.label')} className={control} value={`${row.mode}:${row.event}`} searchable={false} onValueChange={(v) => { const [mode, event] = v.split(':') as ['has' | 'lacks', Row extends { event: infer E } ? E : never]; onChange({ ...row, mode, event }); }} options={options} />
      <span className="text-[14px] text-slate-strong">{t('inTheLast')}</span>
      <Select aria-label={t('days')} className={control} value={String(row.withinDays)} searchable={false} onValueChange={(v) => onChange({ ...row, withinDays: Number(v) })} options={DAYS.map((d) => ({ value: String(d), label: t('nDays', { count: d }) }))} />
    </RowShell>
  );
}

/** One sentence from the builder state, in the viewer's language. */
export function plainWords(s: BuilderState, label: (object: 'person' | 'company' | 'opportunity', apiName: string) => string, t: (k: string, v?: Record<string, string | number>) => string): string {
  const part = (r: Row): string => {
    if (r.kind === 'engagement') return t(`plain.${r.mode}`, { event: t(`event.${r.mode}.${r.event}`).toLowerCase(), days: r.withinDays });
    const object = r.kind === 'related' ? r.object : 'person';
    const f = label(object, r.field).toLowerCase();
    const prefix = r.kind === 'related' ? `${t(`tag.${r.object}`).toLowerCase()} ` : '';
    return `${prefix}${t(`plain.op.${r.op}`, { field: f, value: r.value })}`;
  };
  const groups = s.groups.map((g) => g.rows.filter(rowDone).map(part).join(t('plain.and'))).filter(Boolean);
  return groups.length ? groups.join(t('plain.or')) : '';
}

const downloadCsv = (name: string, rows: string[][]) => {
  const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
};

export function SegmentBuilderPage({ id }: { id?: string }) {
  const t = useTranslations('mktA.builder');
  const router = useRouter();
  const f = useFormat();
  const tenant = getTenant();
  const person = useFieldOptions('person');
  const company = useFieldOptions('company');
  const deal = useFieldOptions('opportunity');
  const saved = useQuery({ queryKey: qk(tenant, 'marketing', 'segment', id ?? 'new'), enabled: !!id, queryFn: async () => (await api.get<{ data: SegmentRec }>(`/records/segment/${id}`)).data });
  const usedIn = useMk<UsedIn[]>(id ? `/segments/${id}/used-in` : null);
  const [name, setName] = useState('');
  const [state, setState] = useState<BuilderState>(emptyBuilder);
  const [rawRules, setRawRules] = useState(false);
  const [initial, setInitial] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loaded, setLoaded] = useState(!id);
  const rules = buildRules(state);
  const key = JSON.stringify(rules);
  const dirty = loaded && JSON.stringify([name, key]) !== initial;

  useEffect(() => {
    if (!saved.data || loaded) return;
    const parsed = parseRules(saved.data.rules);
    setName(saved.data.name);
    setRawRules(parsed === null);
    const st = parsed ?? emptyBuilder();
    setState(st);
    setInitial(JSON.stringify([saved.data.name, JSON.stringify(buildRules(st))]));
    setLoaded(true);
  }, [saved.data, loaded]);
  useEffect(() => { if (!id && loaded && !initial) setInitial(JSON.stringify(['', JSON.stringify(buildRules(emptyBuilder()))])); }, [id, loaded, initial]);

  const run = useMkAction(() => api.post<{ data: Preview }>('/segments/preview', { object: 'person', rules }), { onDone: (r) => setPreview(r.data) });
  const runRef = useRef(run.mutate);
  runRef.current = run.mutate;
  // The count follows the rules as they change, after a short pause.
  useEffect(() => {
    if (!loaded || rawRules) return;
    const h = setTimeout(() => runRef.current(undefined), 400);
    return () => clearTimeout(h);
  }, [key, loaded, rawRules]);

  const save = useMkAction(async () => {
    const body = { name: name.trim(), objectType: 'person', mode: saved.data?.mode ?? 'live', refreshMinutes: saved.data?.refreshMinutes ?? 5, rules: rawRules ? saved.data?.rules : rules };
    const r = id ? await api.patch<{ data: { id: string } }>(`/records/segment/${id}`, body) : await api.post<{ data: { id: string } }>('/records/segment', body);
    await api.post(`/segments/${r.data.id}/refresh`).catch(() => undefined);
    return r.data.id;
  }, { success: t('saved'), onDone: (sid) => { setInitial(JSON.stringify([name, key])); if (!id) router.replace(`/${tenant}/marketing/segments/${sid}`); } });

  const labelOf = (object: 'person' | 'company' | 'opportunity', apiName: string) => (object === 'company' ? company : object === 'opportunity' ? deal : person).find((x) => x.apiName === apiName)?.label ?? apiName;
  const words = plainWords(state, labelOf, t as never);
  const patchGroup = (gi: number, fn: (g: Group) => Group) => setState({ ...state, groups: state.groups.map((g, i) => (i === gi ? fn(g) : g)) });
  const addRow = (row: Row) => patchGroup(state.groups.length - 1, (g) => ({ rows: [...g.rows, row] }));
  const removeGroup = (gi: number) => setState({ ...state, groups: state.groups.length > 1 ? state.groups.filter((_, i) => i !== gi) : [{ rows: [] }] });

  const count = preview?.count ?? saved.data?.memberCount ?? 0;
  const delta = id && saved.data && preview ? preview.count - saved.data.memberCount : null;
  const wa = preview?.reach?.channels.whatsapp;
  const reasons = wa?.reasons ?? {};
  const sum = (...ks: string[]) => ks.reduce((n, k) => n + (reasons[k] ?? 0), 0);
  const noConsent = sum('no_consent', 'consent_expired', 'person_not_found', 'no_contact', 'not_configured');
  const optedOut = sum('consent_withdrawn', 'suppressed');
  const optedIn = Math.max(0, count - noConsent);
  const notOptedOut = Math.max(0, optedIn - optedOut);
  const reachable = wa?.reachable ?? 0;
  const bar = (n: number, tone: string) => <span className="flex h-2 overflow-hidden rounded-[3px] bg-divider"><span className={cn('block h-full rounded-[3px]', tone)} style={{ width: `${count ? Math.min(100, (n / count) * 100) : 0}%` }} /></span>;
  const num = (n: number) => f.number(n);
  const title = name.trim() || t('untitled');
  const owner = saved.data?.createdBy?.name;

  if (id && !loaded) return <RelayPage><MarketingNav current="segments" /><Skeleton className="h-64" /></RelayPage>;

  return (
    <RelayPage>
      <MarketingNav current="segments" />
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <Crumbs items={[{ label: t('crumb.marketing'), href: `/${tenant}/marketing/segments` }, { label: t('crumb.segments'), href: `/${tenant}/marketing/segments` }, title]} />
          <div className="flex flex-wrap items-center gap-3">
            <input aria-label={t('name')} placeholder={t('namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} className="m-0 min-w-[8ch] max-w-full flex-[0_1_auto] bg-transparent [field-sizing:content] text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-focus placeholder:text-text-disabled" />
            <Pill tone={saved.data?.mode === 'static' ? 'neutral' : 'jade'}>{t(saved.data?.mode === 'static' ? 'static' : 'dynamic')}</Pill>
            {dirty && <Pill tone="champagne">{t('unsaved')}</Pill>}
          </div>
          <span className="text-md text-slate">{t('sub', { minutes: saved.data?.refreshMinutes ?? 5, owner: owner ?? '—' })}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={relBtn} disabled={!id} onClick={async () => { const r = await api.get<{ data: { recordId: string; contactable: boolean; exclusionReason: string | null }[] }>(`/segments/${id}/members`, { query: { limit: 500 } }); downloadCsv(title, [[t('csv.id'), t('csv.contactable'), t('csv.reason')], ...r.data.map((m) => [m.recordId, String(m.contactable), m.exclusionReason ?? ''])]); }}><DownloadIcon size={16} aria-hidden />{t('export')}</button>
          <DropdownMenu
            trigger={<button type="button" className={relBtn} disabled={!id}><BroadcastsIcon size={16} aria-hidden />{t('useIn')}</button>}
            items={[
              { label: t('useInBroadcast'), onSelect: () => router.push(`/${tenant}/marketing/broadcasts/new?segment=${id}`) },
              { label: t('useInJourney'), onSelect: () => router.push(`/${tenant}/marketing/journeys/new?segment=${id}`) },
            ]}
          />
          <button type="button" className={relPrimary} disabled={!name.trim() || !dirty || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</button>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-5 max-lg:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('whoTitle')}</h2><span className="text-[13px] text-slate">{t('whoNote')}</span></div>
            {rawRules ? (
              <p className="m-0 text-[14px] text-slate-strong">{t('rawRules')}</p>
            ) : (
              <>
                <p className="m-0 text-lg leading-[1.6]"><span className="text-slate">{t('plainLead')}</span> {words ? t('plainSentence', { words }) : t('plainEmpty')}</p>
                {state.groups.map((g, gi) => (
                  <div key={gi} className="flex flex-col gap-1.5">
                    {gi > 0 && <Joiner>{t('or')}</Joiner>}
                    <div className="flex flex-col gap-1.5 rounded-[12px] p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
                      <div className="flex items-center justify-between">
                        <span className={eyebrowCls + ' !font-semibold'}>{t('group', { n: gi + 1 })}</span>
                        {state.groups.length > 1 && <button type="button" aria-label={t('removeGroup')} onClick={() => removeGroup(gi)} className="text-[12px] font-medium text-slate hover:text-ink">{t('removeGroup')}</button>}
                      </div>
                      {g.rows.length === 0 && <p className="m-0 px-1 text-[13px] text-slate">{t('groupEmpty')}</p>}
                      {g.rows.map((r, ri) => (
                        <div key={ri} className="flex flex-col gap-1.5">
                          {ri > 0 && <Joiner>{t('and')}</Joiner>}
                          {r.kind === 'engagement' ? (
                            <EngagementRow row={r} onChange={(x) => patchGroup(gi, (gg) => ({ rows: gg.rows.map((y, j) => (j === ri ? x : y)) }))} onRemove={() => patchGroup(gi, (gg) => ({ rows: gg.rows.filter((_, j) => j !== ri) }))} />
                          ) : (
                            <FieldRow row={r} tag={r.kind === 'related' ? t(`tag.${r.object}`) : undefined} fields={r.kind === 'related' ? (r.object === 'company' ? company : deal) : person} onChange={(x) => patchGroup(gi, (gg) => ({ rows: gg.rows.map((y, j) => (j === ri ? x : y)) }))} onRemove={() => patchGroup(gi, (gg) => ({ rows: gg.rows.filter((_, j) => j !== ri) }))} />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={cn(relRowBtn, '!h-8 !text-[14px]')} onClick={() => addRow({ kind: 'contact', field: '', op: 'eq', value: '' })}><PlusIcon size={16} aria-hidden />{t('addContact')}</button>
                  <button type="button" className={cn(relRowBtn, '!h-8 !text-[14px]')} onClick={() => addRow({ kind: 'related', object: 'company', field: '', op: 'eq', value: '' })}><PlusIcon size={16} aria-hidden />{t('addAccount')}</button>
                  <button type="button" className={cn(relRowBtn, '!h-8 !text-[14px]')} onClick={() => addRow({ kind: 'engagement', event: 'email_opened', mode: 'has', withinDays: 30 })}><PlusIcon size={16} aria-hidden />{t('addEngagement')}</button>
                  <button type="button" className="inline-flex h-8 items-center gap-2 rounded-[10px] border-0 bg-transparent px-3 text-[14px] font-medium text-slate-strong hover:bg-surface-sunken" onClick={() => setState({ ...state, groups: [...state.groups, { rows: [] }] })}><PlusIcon size={16} aria-hidden />{t('addGroup')}</button>
                </div>
              </>
            )}
          </section>

          <section aria-label={t('reach.title')} className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('reach.title')}</h2><span className="text-[13px] text-slate">{preview?.reach?.sampled ? t('reach.estimated') : t('reach.exact')}</span></div>
            <ReachTable reach={preview?.reach ?? null} total={count} />
            <p className="m-0 text-[12px] text-slate">{t('reach.note')}</p>
          </section>

          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('usedTitle')}</h2></div>
            {!id || !usedIn.data?.length ? <p className="m-0 text-[14px] text-slate">{t('usedEmpty')}</p> : usedIn.data.map((u) => (
              <div key={`${u.kind}${u.id}`} className="flex min-h-9 items-center gap-2 text-[14px]">
                <span className="flex-1">{u.name}</span>
                <Pill tone={u.status === 'active' || u.status === 'sending' ? 'jade' : 'neutral'}>{t(`status.${u.status}`)}</Pill>
              </div>
            ))}
            <span className="text-[12px] text-slate">{t('usedNote')}</span>
          </section>

          {id && <SegmentHistoryCard segmentId={id} />}
        </div>

        <div className="flex flex-col gap-5">
          <section className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('live.title')}</h2><span className="text-[13px] text-slate">{run.isPending ? t('live.updating') : ''}</span></div>
            <span role="status" className="text-[32px] font-semibold tracking-[-0.02em] tabular-nums">{preview || saved.data ? num(count) : '—'} <span className="text-md font-medium text-slate">{t('live.contacts')}{delta !== null && delta !== 0 ? ` · ${t(delta > 0 ? 'live.up' : 'live.down', { n: num(Math.abs(delta)) })}` : ''}</span></span>
            <FunnelLine label={t('live.inSegment')} value={num(count)}>{bar(count, 'bg-div-5')}</FunnelLine>
            <FunnelLine label={t('live.optedIn')} value={num(optedIn)} note={noConsent ? <span className="text-status-critical-text"> · {t('live.withoutConsent', { n: num(noConsent) })}</span> : null}>{bar(optedIn, 'bg-div-5')}</FunnelLine>
            <FunnelLine label={t('live.notOptedOut')} value={num(notOptedOut)} note={optedOut ? <span className="text-slate"> · {t('live.optedOut', { n: num(optedOut) })}</span> : null}>{bar(notOptedOut, 'bg-div-5')}</FunnelLine>
            <FunnelLine label={t('live.reachable')} value={num(reachable)} note={notOptedOut - reachable > 0 ? <span className="text-slate"> · {t('live.blocked', { n: num(notOptedOut - reachable) })}</span> : null}>{bar(reachable, 'bg-jade')}</FunnelLine>
            <div className="flex gap-4 border-t border-divider pt-2 text-[13px] text-slate-strong tabular-nums">
              <span className="inline-flex items-center gap-1.5"><SmsIcon size={14} aria-hidden />{t('live.sms', { n: num(preview?.reach?.channels.sms.reachable ?? 0) })}</span>
              <span className="inline-flex items-center gap-1.5"><EmailIcon size={14} aria-hidden />{t('live.email', { n: num(preview?.reach?.channels.email.reachable ?? 0) })}</span>
            </div>
          </section>

          <section className="flex min-w-0 flex-col gap-1 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
            <div className="mb-2 flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('sample.title')}</h2><span className="text-[13px] text-slate">{t('sample.of', { shown: preview?.sample.slice(0, 6).length ?? 0, total: num(count) })} · <button type="button" className="border-0 bg-transparent p-0 text-[13px] text-slate underline-offset-2 hover:underline" onClick={() => run.mutate(undefined)}>{t('sample.refresh')}</button></span></div>
            {!preview?.sample.length ? <p className="m-0 text-[14px] text-slate">{rowCount(state) ? t('sample.empty') : t('sample.noRules')}</p> : preview.sample.slice(0, 6).map((p) => {
              const full = [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' ') || p.id.slice(0, 8);
              const chan = (c: ChannelKey, icon: ReactNode) => <span key={c} title={t(`reach.${c}`)} className={p.reach?.[c] ? 'text-jade-text' : 'text-text-disabled'}>{icon}</span>;
              return (
                <div key={p.id} className="flex min-h-11 items-center gap-3 border-t border-divider">
                  <span aria-hidden className="flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{initials(full)}</span>
                  <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-medium">{full}</span><span className="truncate text-[12px] text-slate">{[p.jobTitle, p.city].filter(Boolean).join(' · ')}</span></span>
                  {chan('whatsapp', <ConversationsIcon size={14} aria-hidden />)}{chan('sms', <SmsIcon size={14} aria-hidden />)}{chan('email', <EmailIcon size={14} aria-hidden />)}
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </RelayPage>
  );
}

function FunnelLine({ label, value, note, children }: { label: string; value: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="flex justify-between text-[13px]"><span className="text-slate-strong">{label}</span><span className="font-semibold tabular-nums">{value}{note}</span></span>
      {children}
    </div>
  );
}

const REASON_GROUPS: { key: string; reasons: string[] }[] = [
  { key: 'noConsent', reasons: ['no_consent', 'consent_expired', 'not_configured'] },
  { key: 'optedOut', reasons: ['consent_withdrawn'] },
  { key: 'dnd', reasons: ['dnd'] },
  { key: 'suppressed', reasons: ['suppressed', 'channel_disabled'] },
  { key: 'quiet', reasons: ['quiet_hours'] },
];

/** Per channel: how many can be reached, how many are held back and why, from the consent module's own reasons. */
function ReachTable({ reach, total }: { reach: Reach | null; total: number }) {
  const t = useTranslations('mktA.builder.reach');
  const f = useFormat();
  const [open, setOpen] = useState<ChannelKey | null>('whatsapp');
  if (!reach) return <p className="m-0 text-[14px] text-slate">{t('none')}</p>;
  const icons: Record<ChannelKey, ReactNode> = { whatsapp: <ConversationsIcon size={16} aria-hidden />, sms: <SmsIcon size={16} aria-hidden />, email: <EmailIcon size={16} aria-hidden /> };
  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-[minmax(0,120px)_minmax(0,1fr)_72px_72px_72px_16px] items-center gap-3 border-b border-ring pb-2 text-[12px] font-medium tracking-[0.06em] text-slate uppercase max-sm:grid-cols-[1fr_72px_72px]">
        <span>{t('channel')}</span><span className="max-sm:hidden" /><span className="text-right">{t('reachable')}</span><span className="text-right max-sm:hidden">{t('excluded')}</span><span className="text-right max-sm:hidden">{t('noAddress')}</span><span />
      </div>
      {(['whatsapp', 'sms', 'email'] as const).map((c) => {
        const ch = reach.channels[c];
        const noAddr = (ch.reasons.no_address ?? 0) + (ch.reasons.no_contact ?? 0);
        const excluded = Math.max(0, total - ch.reachable - noAddr);
        const pct = (n: number) => `${total ? Math.min(100, (n / total) * 100) : 0}%`;
        return (
          <div key={c} className="flex flex-col border-b border-divider">
            <button type="button" aria-expanded={open === c} onClick={() => setOpen(open === c ? null : c)} className="grid min-h-12 w-full grid-cols-[minmax(0,120px)_minmax(0,1fr)_72px_72px_72px_16px] items-center gap-3 border-0 bg-transparent p-0 text-left text-[14px] max-sm:grid-cols-[1fr_72px_72px]">
              <span className="inline-flex items-center gap-2 font-medium">{icons[c]}{t(`name.${c}`)}</span>
              <span className="flex h-2 overflow-hidden rounded-[3px] bg-divider max-sm:hidden"><span className="h-full bg-jade" style={{ width: pct(ch.reachable) }} /><span className="h-full bg-champagne" style={{ width: pct(excluded) }} /></span>
              <span className="text-right font-semibold tabular-nums">{f.number(ch.reachable)}</span>
              <span className="text-right tabular-nums text-champagne-text max-sm:hidden">{f.number(excluded)}</span>
              <span className="text-right tabular-nums text-slate max-sm:hidden">{f.number(noAddr)}</span>
              <ChevronDownIcon size={14} className={cn('text-slate max-sm:hidden', open === c ? '' : '-rotate-90')} aria-hidden />
            </button>
            {open === c && (
              <div className="flex flex-col bg-surface-sunken">
                {REASON_GROUPS.filter((g) => g.reasons.some((r) => (ch.reasons[r] ?? 0) > 0)).map((g) => {
                  const n = g.reasons.reduce((a, r) => a + (ch.reasons[r] ?? 0), 0);
                  return (
                    <div key={g.key} className="flex items-start justify-between gap-3 border-b border-divider px-3 py-2 last:border-b-0">
                      <span className="flex flex-col"><span className="text-[14px] font-medium">{t(`why.${g.key}.title`, { channel: t(`name.${c}`) })}</span><span className="text-[12px] text-slate">{t(`why.${g.key}.body`)}</span></span>
                      <span className="font-semibold text-champagne-text tabular-nums">{f.number(n)}</span>
                    </div>
                  );
                })}
                {noAddr > 0 && <div className="px-3 py-2 text-[13px] text-slate">{t('plusNoAddress', { n: f.number(noAddr), channel: t(`name.${c}`) })}</div>}
                {excluded === 0 && noAddr === 0 && <div className="px-3 py-2 text-[13px] text-slate">{t('allReachable')}</div>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

