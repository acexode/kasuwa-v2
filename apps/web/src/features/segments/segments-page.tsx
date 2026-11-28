'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Card, initials, PlusIcon, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from '@/features/marketing/chrome';
import { useMk, useMkAction, useRecords } from '@/features/marketing/hooks';
import { buildRules, emptyBuilder, NO_VALUE_OPS, OPS, type ActivityRow, type BuilderState, type Cond, type RelatedRow } from './rules';

type Segment = { id: string; name: string; objectType: string; mode: string; memberCount: number; contactableCount: number; lastMaterialisedAt: string | null };
type HistoryItem = { recordId: string; kind: 'join' | 'leave'; occurredAt: string };
type Preview = { count: number; sample: { id: string; name?: { firstName?: string; lastName?: string } }[] };

const FIELD_HINTS = ['jobTitle', 'city', 'name.firstName', 'name.lastName', 'emails.primaryEmail', 'phones.primaryPhoneNumber', 'companyId', 'createdAt'];
const EVENTS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;

/** Sentence token: a ringed 36px pill holding a bare input, sized to its text. */
function Pill({ value, onChange, label, placeholder, list }: { value: string; onChange: (v: string) => void; label: string; placeholder: string; list?: string }) {
  return (
    <input
      aria-label={label}
      list={list}
      placeholder={placeholder}
      value={value}
      size={Math.max(6, value.length + 1)}
      onChange={(e) => onChange(e.target.value)}
      className="mx-0.5 my-0.5 h-9 rounded-[8px] bg-surface px-2.5 align-middle text-[18px] font-semibold text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none placeholder:font-normal placeholder:text-text-disabled focus:shadow-[inset_0_0_0_1.5px_var(--k-jade)]"
    />
  );
}

const PLAIN_SELECT = 'mx-0.5 cursor-pointer appearance-none bg-transparent align-middle text-[22px] tracking-[-0.01em] text-slate-strong outline-none';

function OpSelect({ value, onChange, label }: { value: Cond['op']; onChange: (o: Cond['op']) => void; label: string }) {
  const t = useTranslations('segments');
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Cond['op'])} className={PLAIN_SELECT}>
      {OPS.map((o) => <option key={o} value={o}>{t(`op.${o}`)}</option>)}
    </select>
  );
}

const Lead = ({ children }: { children: ReactNode }) => <span className="text-slate-strong">{children}</span>;
const Remove = ({ onClick, label }: { onClick: () => void; label: string }) => <button type="button" aria-label={label} onClick={onClick} className="mx-1 align-middle text-[13px] text-text-disabled hover:text-ink">×</button>;
const Add = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="mr-2 inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-dashed border-ring-control bg-transparent px-3 align-middle text-[15px] text-slate-strong">
    <PlusIcon size={14} />{children}
  </button>
);

function CondTokens({ c, onChange, lead, onRemove }: { c: Cond; onChange: (c: Cond) => void; lead: ReactNode; onRemove: () => void }) {
  const t = useTranslations('segments');
  return (
    <div>
      <Lead>{lead}</Lead>{' '}
      <Pill label={t('field')} placeholder={t('field')} list="seg-fields" value={c.field} onChange={(field) => onChange({ ...c, field })} />{' '}
      <OpSelect label={t('operator')} value={c.op} onChange={(op) => onChange({ ...c, op })} />{' '}
      {!NO_VALUE_OPS.includes(c.op) && <Pill label={t('value')} placeholder={t('value')} value={c.value} onChange={(value) => onChange({ ...c, value })} />}
      <Remove label={t('remove')} onClick={onRemove} />
    </div>
  );
}

export function SegmentBuilder({ onSaved }: { onSaved: () => void }) {
  const t = useTranslations('segments');
  const [name, setName] = useState('');
  const [object, setObject] = useState('person');
  const [mode, setMode] = useState('live');
  const [refresh, setRefresh] = useState(60);
  const [s, setS] = useState<BuilderState>(emptyBuilder);
  const [preview, setPreview] = useState<Preview | null>(null);
  const rules = buildRules(s);
  const rulesKey = JSON.stringify([object, rules]);
  const previewIt = useMkAction(() => api.post<{ data: Preview }>('/segments/preview', { object, rules }), { onDone: (r) => setPreview(r.data) });
  const save = useMkAction(() => api.post('/records/segment', { name, objectType: object, mode, refreshMinutes: refresh, rules }), { success: t('saved'), onDone: () => { setName(''); setS(emptyBuilder()); setPreview(null); onSaved(); } });
  // The count and sample follow the sentence as it changes (after a short pause), like the design.
  useEffect(() => {
    const h = setTimeout(() => previewIt.mutate(undefined), 500);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulesKey]);
  const setCond = (i: number, c: Cond) => setS({ ...s, conds: s.conds.map((x, j) => (j === i ? c : x)) });
  const setRel = (i: number, r: RelatedRow) => setS({ ...s, related: s.related.map((x, j) => (j === i ? r : x)) });
  const setAct = (i: number, a: ActivityRow) => setS({ ...s, activity: s.activity.map((x, j) => (j === i ? a : x)) });
  const first = t('sentence.first', { object: t(object === 'lead' ? 'leads' : 'contacts') });
  const dirty = name.trim() !== '' || s.conds.length + s.related.length + s.activity.length > 0;
  const sample = preview?.sample ?? [];
  const fullName = (p: Preview['sample'][number]) => [p.name?.firstName, p.name?.lastName].filter(Boolean).join(' ') || p.id.slice(0, 8);

  return (
    <div className="flex flex-col rounded-[14px] bg-surface shadow-[0_0_0_1px_var(--k-ring)]">
      <datalist id="seg-fields">{FIELD_HINTS.map((f) => <option key={f} value={f} />)}</datalist>
      <div className="flex flex-wrap items-end gap-4 px-6 pt-5 pb-3.5 max-sm:px-4">
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
          <input aria-label={t('name')} placeholder={t('namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} className="m-0 w-full bg-transparent text-[length:var(--k-type-title,32px)] leading-[1.15] font-semibold tracking-[-0.025em] outline-none placeholder:text-text-disabled max-sm:text-2xl" />
          <div className="flex flex-wrap items-center gap-2 text-[14px] text-slate">
            <select aria-label={t('object')} value={object} onChange={(e) => setObject(e.target.value)} className="cursor-pointer appearance-none bg-transparent outline-none"><option value="person">{t('contacts')}</option><option value="lead">{t('leads')}</option></select>
            <span aria-hidden>·</span>
            <select aria-label={t('mode')} value={mode} onChange={(e) => setMode(e.target.value)} className="cursor-pointer appearance-none bg-transparent outline-none"><option value="live">{t('live')}</option><option value="scheduled">{t('scheduled')}</option></select>
            {mode === 'scheduled' && <><span aria-hidden>·</span><label className="inline-flex items-center gap-1">{t('refreshEvery')}<input type="number" min={5} value={refresh} onChange={(e) => setRefresh(Number(e.target.value))} className="h-6 w-14 rounded-[6px] bg-transparent px-1 shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none" /></label></>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {dirty && <span className="inline-flex items-center gap-1.5 text-[13px] text-slate"><span aria-hidden className="size-1.5 rounded-full bg-champagne" />{t('unsaved')}</span>}
          <Button variant="secondary" className="!rounded-[12px] !text-[14px] !font-medium" disabled={!dirty} onClick={() => { setName(''); setS(emptyBuilder()); setPreview(null); }}>{t('discard')}</Button>
          <Button variant="primary" className="!rounded-[12px] !px-4 !text-[14px]" disabled={!name.trim() || save.isPending} onClick={() => save.mutate(undefined)}><span className="inline-flex items-center gap-2.5">{t('save')}<span className="font-mono text-[11px] font-medium text-fg-on-primary/70">⌘S</span></span></Button>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_340px] max-lg:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-[18px] px-6 pt-1 pb-8 max-sm:px-4">
          <div className="text-[22px] leading-[2.1] tracking-[-0.01em]">
            {s.conds.length === 0 ? <div><Lead>{first}</Lead> <span className="text-text-disabled">{t('sentence.empty')}</span></div> : s.conds.map((c, i) => (
              <CondTokens key={i} c={c} lead={i === 0 ? first : t('sentence.and')} onChange={(x) => setCond(i, x)} onRemove={() => setS({ ...s, conds: s.conds.filter((_, j) => j !== i) })} />
            ))}
            {s.related.map((r, i) => (
              <div key={`r${i}`}>
                <Lead>{t('sentence.and')}</Lead>{' '}
                <Pill label={t('relatedObject')} placeholder={t('relatedObject')} value={r.object} onChange={(object) => setRel(i, { ...r, object })} />{' '}
                <select aria-label={t('match')} value={r.match} onChange={(e) => setRel(i, { ...r, match: e.target.value as RelatedRow['match'] })} className={PLAIN_SELECT}><option value="any">{t('matchAny')}</option><option value="none">{t('matchNone')}</option></select>{' '}
                <select aria-label={t('direction')} value={r.direction} onChange={(e) => setRel(i, { ...r, direction: e.target.value as RelatedRow['direction'] })} className={PLAIN_SELECT}><option value="forward">{t('forward')}</option><option value="reverse">{t('reverse')}</option></select>{' '}
                <Pill label={t('via')} placeholder={t('via')} value={r.via} onChange={(via) => setRel(i, { ...r, via })} />
                <CondTokens c={r.cond} lead={t('sentence.where')} onChange={(cond) => setRel(i, { ...r, cond })} onRemove={() => setS({ ...s, related: s.related.filter((_, j) => j !== i) })} />
              </div>
            ))}
            {object === 'person' && s.activity.map((a, i) => (
              <div key={`a${i}`}>
                <Lead>{t('sentence.and')}</Lead>{' '}
                <select aria-label={t('mode')} value={a.mode} onChange={(e) => setAct(i, { ...a, mode: e.target.value as ActivityRow['mode'] })} className={PLAIN_SELECT}><option value="has">{t('has')}</option><option value="lacks">{t('lacks')}</option></select>{' '}
                <select aria-label={t('event')} value={a.kind} onChange={(e) => setAct(i, { ...a, kind: e.target.value })} className="mx-0.5 h-9 cursor-pointer rounded-[8px] bg-surface px-2.5 align-middle text-[18px] font-semibold shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none">{EVENTS.map((e) => <option key={e} value={e}>{t(`events.${e}`)}</option>)}</select>{' '}
                <Lead>{t('sentence.within')}</Lead>{' '}
                <input aria-label={t('withinDays')} type="number" min={1} value={a.withinDays} onChange={(e) => setAct(i, { ...a, withinDays: Number(e.target.value) })} className="mx-0.5 h-9 w-20 rounded-[8px] bg-jade-tint px-2.5 align-middle text-[18px] font-semibold shadow-[inset_0_0_0_1px_var(--k-jade)] outline-none" /> <Lead>{t('days')}</Lead>
                <Remove label={t('remove')} onClick={() => setS({ ...s, activity: s.activity.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <div className="mt-1">
              <Add onClick={() => setS({ ...s, conds: [...s.conds, { field: '', op: 'eq', value: '' }] })}>{t('addCondition')}</Add>
              <Add onClick={() => setS({ ...s, related: [...s.related, { object: '', direction: 'forward', via: '', match: 'any', cond: { field: '', op: 'eq', value: '' } }] })}>{t('addRelated')}</Add>
              {object === 'person' && <Add onClick={() => setS({ ...s, activity: [...s.activity, { kind: 'email_opened', withinDays: 30, mode: 'has', min: 1 }] })}>{t('addEngagement')}</Add>}
            </div>
          </div>
          <div role="status" className="flex flex-wrap items-baseline gap-x-3.5 gap-y-2 border-t border-divider pt-4">
            <span className="text-[34px] font-semibold tracking-[-0.02em] tabular-nums">{preview ? preview.count.toLocaleString() : '—'}</span>
            <span className="text-[16px] text-slate-strong">{t(object === 'lead' ? 'leads' : 'contacts').toLowerCase()}</span>
            <span className="text-[13px] text-slate">{previewIt.isPending ? t('updating') : t('updatedLive')}</span>
          </div>
          <p className="m-0 text-[13px] text-slate">{t('consentNote')}</p>
        </div>
        <aside aria-label={t('sample')} className="border-l border-ring px-6 pt-1 pb-6 max-lg:border-t max-lg:border-l-0">
          <div className="pt-3.5 pb-2 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('sampleHead', { shown: Math.min(6, sample.length), total: preview?.count ?? 0 }).toUpperCase()}</div>
          {sample.length === 0 ? <p className="m-0 text-[13px] text-slate">{t('sampleEmpty')}</p> : sample.slice(0, 6).map((p) => (
            <div key={p.id} className="flex items-center gap-3 border-b border-divider py-2.5">
              <span aria-hidden className="flex size-8 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[10px] font-bold text-slate-strong">{initials(fullName(p))}</span>
              <span className="min-w-0 truncate text-[14px] font-medium">{fullName(p)}</span>
            </div>
          ))}
          <div className="pt-5 pb-2 text-[11px] font-semibold tracking-[0.08em] text-slate">{t('updatesHead')}</div>
          <p className="m-0 text-[14px] leading-normal text-slate-strong">{mode === 'live' ? t('updatesLive') : t('updatesScheduled', { minutes: refresh })}</p>
        </aside>
      </div>
    </div>
  );
}

function History({ id }: { id: string }) {
  const t = useTranslations('segments');
  const h = useMk<HistoryItem[]>(`/segments/${id}/history`);
  if (h.isLoading) return <Skeleton className="h-8" />;
  if (!h.data?.length) return <p className="text-sm text-fg-muted">{t('noHistory')}</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {h.data.slice(0, 20).map((e, i) => <li key={i} className="flex gap-2"><Tag color={e.kind === 'join' ? 'green' : 'orange'}>{t(`history.${e.kind}`)}</Tag><span className="font-mono text-xs text-fg-muted">{e.recordId.slice(0, 8)}</span><span className="text-fg-muted">{new Date(e.occurredAt).toLocaleString()}</span></li>)}
    </ul>
  );
}

export function SegmentsPage() {
  const t = useTranslations('segments');
  const list = useRecords<Segment>('segment');
  const [open, setOpen] = useState<string | null>(null);
  const refresh = useMkAction((id: string) => api.post(`/segments/${id}/refresh`), { success: t('refreshed') });
  return (
    <MarketingFrame title={t('title')} section="segments">
      <p className="text-sm text-fg-muted">{t('intro')}</p>
      <SegmentBuilder onSaved={() => undefined} />
      {list.isLoading ? <Skeleton className="h-24" /> : !list.data?.length ? <p className="text-fg-muted">{t('empty')}</p> : list.data.map((s) => (
        <Card key={s.id} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{s.name}</strong>
            <Tag color={s.mode === 'live' ? 'green' : 'blue'}>{t(s.mode === 'live' ? 'live' : 'scheduled')}</Tag>
            <span className="text-sm text-fg-muted">{t('counts', { members: s.memberCount, contactable: s.contactableCount })}</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => refresh.mutate(s.id)}>{t('refresh')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setOpen(open === s.id ? null : s.id)}>{t('historyToggle')}</Button>
            </span>
          </div>
          {s.memberCount > s.contactableCount && <p className="text-sm text-fg-muted">{t('excludedNote', { count: s.memberCount - s.contactableCount })}</p>}
          {open === s.id && <History id={s.id} />}
        </Card>
      ))}
    </MarketingFrame>
  );
}
