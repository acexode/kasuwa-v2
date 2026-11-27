'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { MarketingFrame } from '@/features/marketing/chrome';
import { useMk, useMkAction, useRecords } from '@/features/marketing/hooks';
import { buildRules, emptyBuilder, NO_VALUE_OPS, OPS, type ActivityRow, type BuilderState, type Cond, type RelatedRow } from './rules';

type Segment = { id: string; name: string; objectType: string; mode: string; memberCount: number; contactableCount: number; lastMaterialisedAt: string | null };
type HistoryItem = { recordId: string; kind: 'join' | 'leave'; occurredAt: string };
type Preview = { count: number; sample: { id: string; name?: { firstName?: string; lastName?: string } }[] };

const FIELD_HINTS = ['jobTitle', 'city', 'name.firstName', 'name.lastName', 'emails.primaryEmail', 'phones.primaryPhoneNumber', 'companyId', 'createdAt'];
const EVENTS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;

function CondRow({ c, onChange, onRemove, lead }: { c: Cond; onChange: (c: Cond) => void; onRemove: () => void; lead?: string }) {
  const t = useTranslations('segments');
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {lead && <span className="min-w-[132px] text-[26px] leading-tight text-slate">{lead}</span>}
      <Input list="seg-fields" aria-label={t('field')} placeholder={t('field')} value={c.field} onChange={(e) => onChange({ ...c, field: e.target.value })} className="w-48" />
      <Select aria-label={t('operator')} value={c.op} onValueChange={(op) => onChange({ ...c, op: op as Cond['op'] })} options={OPS.map((o) => ({ value: o, label: t(`op.${o}`) }))} />
      {!NO_VALUE_OPS.includes(c.op) && <Input aria-label={t('value')} placeholder={t('value')} value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} className="w-48" />}
      <Button size="sm" variant="ghost" onClick={onRemove}>{t('remove')}</Button>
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
  const previewIt = useMkAction(() => api.post<{ data: Preview }>('/segments/preview', { object, rules }), { onDone: (r) => setPreview(r.data) });
  const save = useMkAction(() => api.post('/records/segment', { name, objectType: object, mode, refreshMinutes: refresh, rules }), { success: t('saved'), onDone: () => { setName(''); setS(emptyBuilder()); setPreview(null); onSaved(); } });
  const setCond = (i: number, c: Cond) => setS({ ...s, conds: s.conds.map((x, j) => (j === i ? c : x)) });
  const setRel = (i: number, r: RelatedRow) => setS({ ...s, related: s.related.map((x, j) => (j === i ? r : x)) });
  const setAct = (i: number, a: ActivityRow) => setS({ ...s, activity: s.activity.map((x, j) => (j === i ? a : x)) });

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('new')}</h2>
      <datalist id="seg-fields">{FIELD_HINTS.map((f) => <option key={f} value={f} />)}</datalist>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('object')}>{(id) => <Select id={id} value={object} onValueChange={setObject} options={[{ value: 'person', label: t('contacts') }, { value: 'lead', label: t('leads') }]} />}</Field>
        <Field label={t('mode')}>{(id) => <Select id={id} value={mode} onValueChange={setMode} options={[{ value: 'live', label: t('live') }, { value: 'scheduled', label: t('scheduled') }]} />}</Field>
        {mode === 'scheduled' && <Field label={t('refreshEvery')}>{(id) => <Input id={id} type="number" min={5} value={refresh} onChange={(e) => setRefresh(Number(e.target.value))} />}</Field>}
      </div>

      <h3 className="text-sm font-medium">{t('conditions')}</h3>
      {s.conds.map((c, i) => <CondRow key={i} lead={i === 0 ? t('sentence.first', { object: t(object === 'lead' ? 'leads' : 'contacts') }) : t('sentence.and')} c={c} onChange={(x) => setCond(i, x)} onRemove={() => setS({ ...s, conds: s.conds.filter((_, j) => j !== i) })} />)}
      <div><Button size="sm" onClick={() => setS({ ...s, conds: [...s.conds, { field: '', op: 'eq', value: '' }] })}>{t('addCondition')}</Button></div>

      <h3 className="text-sm font-medium">{t('related')}</h3>
      {s.related.map((r, i) => (
        <div key={i} className="flex flex-col gap-2 rounded border border-border p-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label={t('relatedObject')} placeholder={t('relatedObject')} value={r.object} onChange={(e) => setRel(i, { ...r, object: e.target.value })} className="w-40" />
            <Select aria-label={t('direction')} value={r.direction} onValueChange={(d) => setRel(i, { ...r, direction: d as RelatedRow['direction'] })} options={[{ value: 'forward', label: t('forward') }, { value: 'reverse', label: t('reverse') }]} />
            <Input aria-label={t('via')} placeholder={t('via')} value={r.via} onChange={(e) => setRel(i, { ...r, via: e.target.value })} className="w-40" />
            <Select aria-label={t('match')} value={r.match} onValueChange={(m) => setRel(i, { ...r, match: m as RelatedRow['match'] })} options={[{ value: 'any', label: t('matchAny') }, { value: 'none', label: t('matchNone') }]} />
            <Button size="sm" variant="ghost" onClick={() => setS({ ...s, related: s.related.filter((_, j) => j !== i) })}>{t('remove')}</Button>
          </div>
          <CondRow c={r.cond} onChange={(cond) => setRel(i, { ...r, cond })} onRemove={() => setRel(i, { ...r, cond: { field: '', op: 'eq', value: '' } })} />
        </div>
      ))}
      <div><Button size="sm" onClick={() => setS({ ...s, related: [...s.related, { object: '', direction: 'forward', via: '', match: 'any', cond: { field: '', op: 'eq', value: '' } }] })}>{t('addRelated')}</Button></div>

      {object === 'person' && (
        <>
          <h3 className="text-sm font-medium">{t('engagement')}</h3>
          {s.activity.map((a, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Select aria-label={t('mode')} value={a.mode} onValueChange={(m) => setAct(i, { ...a, mode: m as ActivityRow['mode'] })} options={[{ value: 'has', label: t('has') }, { value: 'lacks', label: t('lacks') }]} />
              <Select aria-label={t('event')} value={a.kind} onValueChange={(k) => setAct(i, { ...a, kind: k })} options={EVENTS.map((e) => ({ value: e, label: t(`events.${e}`) }))} />
              <Input aria-label={t('withinDays')} type="number" min={1} value={a.withinDays} onChange={(e) => setAct(i, { ...a, withinDays: Number(e.target.value) })} className="w-24" />
              <span className="text-sm text-fg-muted">{t('days')}</span>
              <Button size="sm" variant="ghost" onClick={() => setS({ ...s, activity: s.activity.filter((_, j) => j !== i) })}>{t('remove')}</Button>
            </div>
          ))}
          <div><Button size="sm" onClick={() => setS({ ...s, activity: [...s.activity, { kind: 'email_opened', withinDays: 30, mode: 'has', min: 1 }] })}>{t('addEngagement')}</Button></div>
        </>
      )}

      <div className="flex items-center gap-2">
        <Button onClick={() => previewIt.mutate(undefined)}>{t('preview')}</Button>
        <Button variant="primary" disabled={!name.trim()} onClick={() => save.mutate(undefined)}>{t('save')}</Button>
        {preview && <span role="status" className="text-sm text-fg-muted">{t('previewCount', { count: preview.count })}</span>}
      </div>
    </Card>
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
