'use client';

import { Chip } from './chip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Select, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { useFormat } from '@/lib/preferences';
import { useData, useDo } from './hooks';

type Policy = {
  id: string; name: string; objectApiName: string; ageField: string; ageDays: number; action: 'DELETE' | 'ANONYMISE'; isActive: boolean;
  lastRunAt: string | null; criteria: unknown;
};
export type RetentionReport = {
  policyName: string; dryRun: boolean; cutoff: string; matched: number; heldCount: number; eligible: number; deleted: number; anonymised: number;
  failed: number; truncated: boolean; certificateId: string | null; sampleIds: string[];
};

const OBJECTS = ['note', 'task', 'person', 'company', 'opportunity', 'attachment', 'timelineActivity'];

/** Retention policies with a dry-run preview before anything is deleted. */
export function RetentionTab() {
  const t = useTranslations('compliance');
  const f = useFormat();
  const confirm = useConfirm();
  const list = useData<Policy[]>('/records/retentionPolicy?limit=100').data;
  const [form, setForm] = useState({ name: '', objectApiName: 'note', ageDays: '365', action: 'DELETE', criteria: '' });
  const [report, setReport] = useState<RetentionReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const create = useDo(
    () => {
      let criteria: unknown = null;
      if (form.criteria.trim()) {
        try { criteria = JSON.parse(form.criteria); } catch { throw new Error(t('retentionBadJson')); }
      }
      return api.post('/records/retentionPolicy', { name: form.name, objectApiName: form.objectApiName, ageDays: Number(form.ageDays), action: form.action, criteria, ageField: 'createdAt' });
    },
    { success: t('saved'), onDone: () => { setForm({ ...form, name: '', criteria: '' }); setError(null); } },
  );
  const run = useDo((v: { id: string; dryRun: boolean }) => api.post<{ data: RetentionReport }>(`/compliance/retention/policies/${v.id}/run`, { dryRun: v.dryRun }), { onDone: (r) => setReport(r.data) });
  const toggle = useDo((p: Policy) => api.patch(`/records/retentionPolicy/${p.id}`, { isActive: !p.isActive }));

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h3 className="font-medium">{t('retentionNew')}</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t('name')}>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label={t('object')}>{(id) => <Select id={id} value={form.objectApiName} onValueChange={(v) => setForm({ ...form, objectApiName: v })} options={OBJECTS.map((o) => ({ value: o, label: o }))} />}</Field>
          <Field label={t('retentionAge')}>{(id) => <Input id={id} inputMode="numeric" value={form.ageDays} onChange={(e) => setForm({ ...form, ageDays: e.target.value })} />}</Field>
          <Field label={t('retentionAction')}>{(id) => <Select id={id} value={form.action} onValueChange={(v) => setForm({ ...form, action: v })} options={['DELETE', 'ANONYMISE'].map((a) => ({ value: a, label: t(`retentionActions.${a}`) }))} />}</Field>
        </div>
        <Field label={t('retentionCriteria')} hint={t('retentionCriteriaHint')}>{(id) => <Textarea id={id} rows={2} value={form.criteria} onChange={(e) => setForm({ ...form, criteria: e.target.value })} />}</Field>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div><Button variant="primary" disabled={!form.name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onError: (e) => setError((e as Error).message) })}>{t('create')}</Button></div>
      </Card>

      {report ? (
        <Banner tone={report.dryRun ? 'info' : 'success'} title={report.dryRun ? t('retentionPreview', { name: report.policyName }) : t('retentionDone', { name: report.policyName })}>
          <div className="flex flex-col gap-1 text-sm">
            <span>{t('retentionCounts', { matched: report.matched, held: report.heldCount, eligible: report.eligible })}</span>
            {!report.dryRun ? <span>{t('retentionActed', { deleted: report.deleted, anonymised: report.anonymised, failed: report.failed })}</span> : null}
            {report.truncated ? <span>{t('retentionTruncated')}</span> : null}
            {report.certificateId ? <span className="font-mono">{t('certificate')}: {report.certificateId}</span> : null}
          </div>
        </Banner>
      ) : null}

      <Card className="divide-y divide-border p-0">
        {list && list.length === 0 ? <EmptyState title={t('retentionEmpty')} /> : null}
        {list?.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
            <span className="font-medium">{p.name}</span>
            <Tag color="gray">{p.objectApiName}</Tag>
            <Chip tone={p.action === 'DELETE' ? 'danger' : 'warning'}>{t(`retentionActions.${p.action}`)}</Chip>
            <span className="text-sm text-fg-muted">{t('retentionOlder', { days: p.ageDays })}</span>
            {p.lastRunAt ? <span className="text-sm text-fg-subtle">{t('lastRun', { when: f.relative(new Date(p.lastRunAt)) })}</span> : null}
            <span className="ml-auto flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => toggle.mutate(p)}>{p.isActive ? t('disable') : t('enable')}</Button>
              <Button size="sm" variant="secondary" loading={run.isPending} onClick={() => run.mutate({ id: p.id, dryRun: true })}>{t('preview')}</Button>
              <Button
                size="sm" variant="danger"
                onClick={async () => { if (await confirm({ title: t('retentionRunTitle', { name: p.name }), description: t('retentionRunBody'), confirmLabel: t('retentionRun'), danger: true })) run.mutate({ id: p.id, dryRun: false }); }}
              >
                {t('retentionRun')}
              </Button>
            </span>
          </div>
        ))}
      </Card>
    </div>
  );
}
