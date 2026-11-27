'use client';

import { Chip } from './chip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Dialog, EmptyState, Field, Input, Select, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useData, useDo } from './hooks';

type Hold = {
  id: string; name: string; scopeType: 'RECORD' | 'PERSON' | 'PROGRAMME'; targetObject: string | null; targetId: string | null; scopeProgrammeId: string | null;
  reason: string | null; status: 'ACTIVE' | 'RELEASED'; placedAt: string; releasedAt: string | null; releaseReason: string | null;
};
type HoldEvent = { id: string; action: string; createdAt: string; detail: Record<string, unknown> };

function Trail({ id }: { id: string }) {
  const t = useTranslations('compliance');
  const f = useFormat();
  const q = useData<HoldEvent[]>(`/compliance/legal-holds/${id}/events`);
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {q.data?.map((e) => <li key={e.id}><span className="text-fg-muted">{f.dateTime(new Date(e.createdAt))}</span> {t(`holdAction.${e.action}`)}</li>)}
    </ul>
  );
}

/** Legal holds: place, release with a reason, and read the audit trail. */
export function HoldsTab() {
  const t = useTranslations('compliance');
  const holds = useData<Hold[]>('/records/legalHold?limit=100&sort=createdAt:desc').data;
  const [form, setForm] = useState({ name: '', scopeType: 'PERSON', targetObject: '', targetId: '', programmeId: '', reason: '' });
  const [releasing, setReleasing] = useState<Hold | null>(null);
  const [trail, setTrail] = useState<Hold | null>(null);
  const [why, setWhy] = useState('');
  const place = useDo(
    () => api.post('/compliance/legal-holds', {
      name: form.name, scopeType: form.scopeType, reason: form.reason || undefined,
      ...(form.scopeType === 'PROGRAMME' ? { programmeId: form.programmeId } : { targetId: form.targetId, ...(form.scopeType === 'RECORD' ? { targetObject: form.targetObject } : {}) }),
    }),
    { success: t('holdPlaced'), onDone: () => setForm({ ...form, name: '', targetId: '', reason: '' }) },
  );
  const release = useDo((h: Hold) => api.post(`/compliance/legal-holds/${h.id}/release`, { reason: why }), { success: t('holdReleased'), onDone: () => { setReleasing(null); setWhy(''); } });
  const ready = form.name.trim() && (form.scopeType === 'PROGRAMME' ? form.programmeId : form.targetId && (form.scopeType !== 'RECORD' || form.targetObject));

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('holdNew')}</h3>
        <p className="text-sm text-fg-muted">{t('holdHint')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label={t('holdScope')}>{(id) => <Select id={id} value={form.scopeType} onValueChange={(v) => setForm({ ...form, scopeType: v })} options={['PERSON', 'RECORD', 'PROGRAMME'].map((s) => ({ value: s, label: t(`holdScopes.${s}`) }))} />}</Field>
          {form.scopeType === 'RECORD' ? <Field label={t('object')}>{(id) => <Input id={id} value={form.targetObject} onChange={(e) => setForm({ ...form, targetObject: e.target.value })} />}</Field> : null}
          {form.scopeType === 'PROGRAMME' ? (
            <Field label={t('holdProgrammeId')}>{(id) => <Input id={id} value={form.programmeId} onChange={(e) => setForm({ ...form, programmeId: e.target.value })} />}</Field>
          ) : (
            <Field label={t('holdTargetId')}>{(id) => <Input id={id} value={form.targetId} onChange={(e) => setForm({ ...form, targetId: e.target.value })} />}</Field>
          )}
        </div>
        <Field label={t('reason')}>{(id) => <Textarea id={id} rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}</Field>
        <div><Button variant="primary" disabled={!ready} loading={place.isPending} onClick={() => place.mutate(undefined)}>{t('holdPlace')}</Button></div>
      </Card>

      <Card className="divide-y divide-border p-0">
        {holds && holds.length === 0 ? <EmptyState title={t('holdEmpty')} /> : null}
        {holds?.map((h) => (
          <div key={h.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
            <span className="font-medium">{h.name}</span>
            <Tag color="gray">{t(`holdScopes.${h.scopeType}`)}</Tag>
            <Chip tone={h.status === 'ACTIVE' ? 'danger' : 'neutral'}>{t(`holdStatus.${h.status}`)}</Chip>
            <span className="font-mono text-sm text-fg-muted">{h.targetId ?? h.scopeProgrammeId}</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setTrail(h)}>{t('holdTrail')}</Button>
              {h.status === 'ACTIVE' ? <Button size="sm" variant="secondary" onClick={() => setReleasing(h)}>{t('holdRelease')}</Button> : null}
            </span>
          </div>
        ))}
      </Card>

      {releasing ? (
        <Dialog
          open onOpenChange={(o) => !o && setReleasing(null)} title={t('holdReleaseTitle', { name: releasing.name })} closeLabel={t('close')}
          footer={<><Button variant="ghost" onClick={() => setReleasing(null)}>{t('cancel')}</Button><Button variant="primary" disabled={!why.trim()} loading={release.isPending} onClick={() => release.mutate(releasing)}>{t('holdRelease')}</Button></>}
        >
          <Field label={t('holdReleaseReason')}>{(id) => <Textarea id={id} rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
        </Dialog>
      ) : null}
      {trail ? (
        <Dialog open onOpenChange={(o) => !o && setTrail(null)} title={t('holdTrailTitle', { name: trail.name })} closeLabel={t('close')}>
          <Trail id={trail.id} />
        </Dialog>
      ) : null}
    </div>
  );
}
