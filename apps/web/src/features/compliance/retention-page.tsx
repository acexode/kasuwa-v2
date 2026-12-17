'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, Field, Input, LockIcon, PlayIcon, PlusIcon, PreviewIcon, Select, Switch, Textarea, TrashIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { SettingsPage } from '@/features/settings/chrome';
import { outlineBtn } from '@/features/settings/layouts-portals/lp-ui';
import { useConfirm } from '@/shell/confirm';
import { CpCard, CpEmpty, cpRow, dayMonth, RowMenu } from './cp-ui';
import { useData, useDo } from './hooks';

type Policy = {
  id: string; name: string; objectApiName: string; ageField: string; ageDays: number; action: 'DELETE' | 'ANONYMISE'; isActive: boolean;
  lastRunAt: string | null; criteria: unknown;
};
export type RetentionReport = {
  policyName: string; dryRun: boolean; cutoff: string; matched: number; heldCount: number; eligible: number; deleted: number; anonymised: number;
  failed: number; truncated: boolean; certificateId: string | null; sampleIds: string[];
};
type Hold = {
  id: string; name: string; scopeType: 'RECORD' | 'PERSON' | 'PROGRAMME'; targetObject: string | null; targetId: string | null; scopeProgrammeId: string | null;
  reason: string | null; status: 'ACTIVE' | 'RELEASED'; placedAt: string; releasedAt: string | null; releaseReason: string | null; createdBy?: { name?: string } | null;
};
type HoldEvent = { id: string; action: string; createdAt: string };
type Cert = { id: string; kind: string; subject: string; hash: string; createdAt: string; body: Record<string, unknown> };

const OBJECTS = ['note', 'task', 'person', 'company', 'opportunity', 'attachment', 'timelineActivity'];

const download = (c: Cert): void => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(c, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `certificate-${c.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

/** "3 Mar" style day for the lines under a row. */
const dayOf = dayMonth;

function RetentionRules() {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const locale = useLocale();
  const confirm = useConfirm();
  const list = useData<Policy[]>('/records/retentionPolicy?limit=100').data;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', objectApiName: 'note', ageDays: '365', action: 'DELETE', criteria: '' });
  const [report, setReport] = useState<RetentionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ageOk = /^\d{1,5}$/.test(form.ageDays.trim()) && Number(form.ageDays) >= 1;

  const create = useDo(
    () => {
      let criteria: unknown = null;
      if (form.criteria.trim()) {
        try { criteria = JSON.parse(form.criteria); } catch { throw new Error(tc('retentionBadJson')); }
      }
      return api.post('/records/retentionPolicy', { name: form.name, objectApiName: form.objectApiName, ageDays: Number(form.ageDays), action: form.action, criteria, ageField: 'createdAt' });
    },
    { success: t('saved'), onDone: () => { setForm({ ...form, name: '', criteria: '' }); setError(null); setOpen(false); } },
  );
  const run = useDo((v: { id: string; dryRun: boolean }) => api.post<{ data: RetentionReport }>(`/compliance/retention/policies/${v.id}/run`, { dryRun: v.dryRun }), { onDone: (r) => setReport(r.data) });
  const del = useDo((id: string) => api.delete(`/records/retentionPolicy/${id}`));
  const toggle = useDo((p: Policy) => api.patch(`/records/retentionPolicy/${p.id}`, { isActive: !p.isActive }));

  return (
    <CpCard
      title={t('retention.rules')}
      sub={t('retention.rulesSub')}
      action={<button type="button" className={outlineBtn} onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden />{t('retention.newRule')}</button>}
    >
      {report ? (
        <Banner tone={report.dryRun ? 'info' : 'success'} title={report.dryRun ? tc('retentionPreview', { name: report.policyName }) : tc('retentionDone', { name: report.policyName })}>
          <div className="flex flex-col gap-1 text-sm">
            <span>{tc('retentionCounts', { matched: report.matched, held: report.heldCount, eligible: report.eligible })}</span>
            {!report.dryRun ? <span>{tc('retentionActed', { deleted: report.deleted, anonymised: report.anonymised, failed: report.failed })}</span> : null}
            {report.truncated ? <span>{tc('retentionTruncated')}</span> : null}
            {report.certificateId ? <span className="font-mono">{tc('certificate')}: {report.certificateId}</span> : null}
          </div>
        </Banner>
      ) : null}
      {list && list.length === 0 ? <CpEmpty>{t('retention.empty')}</CpEmpty> : null}
      <div className="flex flex-col">
        {list?.map((p) => (
          <div key={p.id} className={cpRow}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[14px] font-semibold">{p.name}</span>
              <span className="text-[12px] text-slate">{[p.objectApiName, t(`retention.actions.${p.action}`), t('retention.older', { days: p.ageDays })].join(' · ')}</span>
            </span>
            <span className="text-[13px] text-slate-strong tabular-nums">{p.lastRunAt ? t('retention.lastRun', { date: dayOf(p.lastRunAt, locale) }) : t('retention.neverRun')}</span>
            <Switch checked={p.isActive} onCheckedChange={() => toggle.mutate(p)} aria-label={t('retention.active', { name: p.name })} />
            <RowMenu
              label={t('retention.ruleActions')}
              items={[
                { label: t('retention.preview'), icon: <PreviewIcon size={16} />, onSelect: () => run.mutate({ id: p.id, dryRun: true }) },
                { label: t('retention.runNow'), icon: <PlayIcon size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: tc('retentionRunTitle', { name: p.name }), description: tc('retentionRunBody'), confirmLabel: tc('retentionRun'), danger: true })) run.mutate({ id: p.id, dryRun: false }); } },
                { label: t('retention.delete'), icon: <TrashIcon size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: t('retention.deleteTitle', { name: p.name }), confirmLabel: t('retention.delete'), danger: true })) del.mutate(p.id); } },
              ]}
            />
          </div>
        ))}
      </div>
      <Dialog
        open={open} onOpenChange={setOpen} title={t('retention.newRule')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!form.name.trim() || !ageOk} loading={create.isPending} onClick={() => create.mutate(undefined, { onError: (e) => setError((e as Error).message) })}>{tc('create')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tc('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={tc('object')}>{(id) => <Select id={id} value={form.objectApiName} onValueChange={(v) => setForm({ ...form, objectApiName: v })} options={OBJECTS.map((o) => ({ value: o, label: o }))} />}</Field>
            <Field label={tc('retentionAge')} error={form.ageDays !== '' && !ageOk ? tc('retentionAgeInvalid') : undefined}>{(id) => <Input id={id} inputMode="numeric" value={form.ageDays} onChange={(e) => setForm({ ...form, ageDays: e.target.value })} />}</Field>
            <Field label={tc('retentionAction')}>{(id) => <Select id={id} value={form.action} onValueChange={(v) => setForm({ ...form, action: v })} options={['DELETE', 'ANONYMISE'].map((a) => ({ value: a, label: tc(`retentionActions.${a}`) }))} />}</Field>
          </div>
          <Field label={tc('retentionCriteria')} hint={tc('retentionCriteriaHint')}>{(id) => <Textarea id={id} rows={2} value={form.criteria} onChange={(e) => setForm({ ...form, criteria: e.target.value })} />}</Field>
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </div>
      </Dialog>
    </CpCard>
  );
}

function Trail({ id }: { id: string }) {
  const tc = useTranslations('compliance');
  const f = useLocale();
  const q = useData<HoldEvent[]>(`/compliance/legal-holds/${id}/events`);
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
      {q.data?.map((e) => <li key={e.id}><span className="text-slate">{new Date(e.createdAt).toLocaleString(f)}</span> {tc(`holdAction.${e.action}`)}</li>)}
    </ul>
  );
}

function LegalHolds() {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const locale = useLocale();
  const holds = useData<Hold[]>('/records/legalHold?limit=100&sort=createdAt:desc').data;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', scopeType: 'PERSON', targetObject: '', targetId: '', programmeId: '', reason: '' });
  const [releasing, setReleasing] = useState<Hold | null>(null);
  const [trail, setTrail] = useState<Hold | null>(null);
  const [why, setWhy] = useState('');
  const place = useDo(
    () => api.post('/compliance/legal-holds', {
      name: form.name, scopeType: form.scopeType, reason: form.reason || undefined,
      ...(form.scopeType === 'PROGRAMME' ? { programmeId: form.programmeId } : { targetId: form.targetId, ...(form.scopeType === 'RECORD' ? { targetObject: form.targetObject } : {}) }),
    }),
    { success: tc('holdPlaced'), onDone: () => { setForm({ ...form, name: '', targetId: '', reason: '' }); setOpen(false); } },
  );
  const release = useDo((h: Hold) => api.post(`/compliance/legal-holds/${h.id}/release`, { reason: why }), { success: tc('holdReleased'), onDone: () => { setReleasing(null); setWhy(''); } });
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const idValue = form.scopeType === 'PROGRAMME' ? form.programmeId : form.targetId;
  const idBad = idValue.trim() !== '' && !UUID.test(idValue.trim());
  const ready = form.name.trim() && !idBad && (form.scopeType === 'PROGRAMME' ? form.programmeId : form.targetId && (form.scopeType !== 'RECORD' || form.targetObject));
  const active = holds?.filter((h) => h.status === 'ACTIVE').length ?? 0;

  return (
    <CpCard
      title={t('holds.title', { count: active })}
      sub={t('holds.sub')}
      action={<button type="button" className={outlineBtn} onClick={() => setOpen(true)}><LockIcon size={16} aria-hidden />{t('holds.place')}</button>}
    >
      {holds && holds.length === 0 ? <CpEmpty>{tc('holdEmpty')}</CpEmpty> : null}
      <div className="flex flex-col">
        {holds?.map((h) => {
          const released = h.status === 'RELEASED';
          const bits = [tc(`holdScopes.${h.scopeType}`), h.reason, t('holds.placed', { who: h.createdBy?.name ?? t('holds.someone'), date: dayOf(h.placedAt, locale) })].filter(Boolean);
          return (
            <div key={h.id} className={cpRow}>
              <span aria-hidden className={`inline-flex size-8 flex-none items-center justify-center rounded-nav ${released ? 'bg-divider text-slate' : 'bg-champagne-tint text-champagne-text'}`}><LockIcon size={16} /></span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[14px] font-semibold">{h.name}</span>
                <span className="text-[12px] text-slate">{bits.join(' · ')}</span>
              </span>
              <span className="text-[13px] text-slate-strong tabular-nums">{released && h.releasedAt ? t('holds.released', { date: dayOf(h.releasedAt, locale) }) : t('holds.untilReleased')}</span>
              {released ? <span className="w-[72px]" /> : <button type="button" className="h-8 w-[72px] rounded-nav border-0 bg-transparent text-[14px] font-medium text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus" onClick={() => setReleasing(h)}>{tc('holdRelease')}</button>}
              <RowMenu label={t('holds.actions')} items={[{ label: tc('holdTrail'), icon: <PreviewIcon size={16} />, onSelect: () => setTrail(h) }]} />
            </div>
          );
        })}
      </div>

      <Dialog
        open={open} onOpenChange={setOpen} title={tc('holdNew')} description={tc('holdHint')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!ready} loading={place.isPending} onClick={() => place.mutate(undefined)}>{tc('holdPlace')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tc('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label={tc('holdScope')}>{(id) => <Select id={id} value={form.scopeType} onValueChange={(v) => setForm({ ...form, scopeType: v })} options={['PERSON', 'RECORD', 'PROGRAMME'].map((s) => ({ value: s, label: tc(`holdScopes.${s}`) }))} />}</Field>
          {form.scopeType === 'RECORD' ? <Field label={tc('object')}>{(id) => <Input id={id} value={form.targetObject} onChange={(e) => setForm({ ...form, targetObject: e.target.value })} />}</Field> : null}
          {form.scopeType === 'PROGRAMME' ? (
            <Field label={tc('holdProgrammeId')} error={idBad ? tc('holdIdInvalid') : undefined}>{(id) => <Input id={id} value={form.programmeId} onChange={(e) => setForm({ ...form, programmeId: e.target.value })} />}</Field>
          ) : (
            <Field label={tc('holdTargetId')} error={idBad ? tc('holdIdInvalid') : undefined}>{(id) => <Input id={id} value={form.targetId} onChange={(e) => setForm({ ...form, targetId: e.target.value })} />}</Field>
          )}
          <Field label={tc('reason')}>{(id) => <Textarea id={id} rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}</Field>
        </div>
      </Dialog>
      {releasing ? (
        <Dialog
          open onOpenChange={(o) => !o && setReleasing(null)} title={tc('holdReleaseTitle', { name: releasing.name })} closeLabel={t('close')}
          footer={<><Button variant="ghost" onClick={() => setReleasing(null)}>{t('cancel')}</Button><Button variant="primary" disabled={!why.trim()} loading={release.isPending} onClick={() => release.mutate(releasing)}>{tc('holdRelease')}</Button></>}
        >
          <Field label={tc('holdReleaseReason')}>{(id) => <Textarea id={id} rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
        </Dialog>
      ) : null}
      {trail ? (
        <Dialog open onOpenChange={(o) => !o && setTrail(null)} title={tc('holdTrailTitle', { name: trail.name })} closeLabel={t('close')}>
          <Trail id={trail.id} />
        </Dialog>
      ) : null}
    </CpCard>
  );
}

function Certificates() {
  const t = useTranslations('settingsCompliance');
  const tc = useTranslations('compliance');
  const locale = useLocale();
  const list = useData<Cert[]>('/compliance/certificates').data;
  return (
    <CpCard title={t('certs.title')} sub={t('certs.sub')}>
      {list && list.length === 0 ? <CpEmpty>{tc('certificatesEmpty')}</CpEmpty> : null}
      <div className="flex flex-col">
        {list?.map((c) => (
          <div key={c.id} className={cpRow}>
            <span className="w-[72px] flex-none font-mono text-[12px] text-slate-strong">{c.id.slice(0, 8)}</span>
            <span className="min-w-0 flex-1 text-[14px]">{tc(`certKinds.${c.kind}`)} · {c.subject}</span>
            <span className="text-[13px] text-slate-strong tabular-nums">{dayOf(c.createdAt, locale)}</span>
            <button type="button" aria-label={t('certs.download', { subject: c.subject })} title={tc('download')} onClick={() => download(c)} className="inline-flex size-8 flex-none items-center justify-center rounded-nav text-slate-strong outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><PreviewIcon size={18} aria-hidden /></button>
          </div>
        ))}
      </div>
    </CpCard>
  );
}

/** Retention and legal holds: what is deleted when, what is frozen for disputes, and the proof of what was removed. */
export function RetentionPage() {
  const t = useTranslations('settingsCompliance');
  return (
    <SettingsPage wide title={t('retention.title')} description={t('retention.description')}>
      <RetentionRules />
      <LegalHolds />
      <Certificates />
    </SettingsPage>
  );
}
