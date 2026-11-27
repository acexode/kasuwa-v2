'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Dialog, EmptyState, Field, Input, Select, Tag, Textarea } from '@kasuwa/ui';
import { API_BASE, api, getAccessToken, getTenant } from '@/lib/api';
import { Chip } from '@/features/compliance/chip';
import { useData, useDo } from '@/features/compliance/hooks';
import { useFormat } from '@/lib/preferences';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Dsar = {
  id: string; personId: string | null; type: 'ACCESS' | 'ERASURE'; regime: string; status: string; identityStatus: string; requesterName: string | null;
  requesterEmail: string | null; receivedAt: string; dueAt: string | null; completedAt: string | null; notes: string | null; certificateId: string | null;
  clock: 'on_track' | 'due_soon' | 'overdue' | 'closed'; result: { retained?: unknown[]; blockedByLegalHold?: string[] } | null;
};

const CLOCK_TONE = { on_track: 'success', due_soon: 'warning', overdue: 'danger', closed: 'neutral' } as const;

async function downloadExport(d: Dsar): Promise<void> {
  const res = await fetch(`${API_BASE}/privacy/dsar/${d.id}/export`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
  if (!res.ok) return void notify.error(new Error(res.statusText));
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `dsar-${d.id}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

/** DSAR queue: log requests, verify identity, fulfil access (ZIP) or erasure (certificate), watch the statutory clock. */
export function DsarPage() {
  const t = useTranslations('privacy');
  const f = useFormat();
  const confirm = useConfirm();
  const [status, setStatus] = useState('');
  const queue = useData<Dsar[]>(`/privacy/dsar${status ? `?status=${status}` : ''}`);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ type: 'ACCESS', personId: '', requesterName: '', requesterEmail: '', regime: '' });
  const [reject, setReject] = useState<Dsar | null>(null);
  const [reason, setReason] = useState('');

  const create = useDo(
    () => api.post('/privacy/dsar', { type: form.type, personId: form.personId || undefined, requesterName: form.requesterName || undefined, requesterEmail: form.requesterEmail || undefined, regime: form.regime || undefined }),
    { success: t('created'), onDone: () => { setOpen(false); setForm({ ...form, personId: '', requesterName: '', requesterEmail: '' }); } },
  );
  const verify = useDo((v: { id: string; status: string }) => api.post(`/privacy/dsar/${v.id}/identity`, { status: v.status }));
  const access = useDo((id: string) => api.post(`/privacy/dsar/${id}/fulfil-access`), { success: t('accessDone') });
  const erase = useDo((id: string) => api.post(`/privacy/dsar/${id}/fulfil-erasure`, {}), { success: t('erasureDone') });
  const rej = useDo((d: Dsar) => api.post(`/privacy/dsar/${d.id}/reject`, { reason }), { onDone: () => { setReject(null); setReason(''); } });

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <Select className="ml-auto w-48" value={status || 'all'} onValueChange={(v) => setStatus(v === 'all' ? '' : v)} options={['all', 'RECEIVED', 'VERIFYING', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'].map((s) => ({ value: s, label: s === 'all' ? t('all') : t(`status.${s}`) }))} />
        <Button variant="primary" onClick={() => setOpen(true)}>{t('new')}</Button>
      </div>

      <Card className="divide-y divide-border p-0">
        {queue.data && queue.data.length === 0 ? <EmptyState title={t('empty')} /> : null}
        {queue.data?.map((d) => (
          <div key={d.id} className="flex flex-col gap-2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Tag color={d.type === 'ERASURE' ? 'red' : 'blue'}>{t(`types.${d.type}`)}</Tag>
              <span className="font-medium">{d.requesterName ?? d.requesterEmail ?? d.id.slice(0, 8)}</span>
              <Chip tone="neutral">{t(`status.${d.status}`)}</Chip>
              <Chip tone={d.identityStatus === 'VERIFIED' ? 'success' : d.identityStatus === 'FAILED' ? 'danger' : 'warning'}>{t(`identity.${d.identityStatus}`)}</Chip>
              <Chip tone={CLOCK_TONE[d.clock]}>{t(`clock.${d.clock}`)}</Chip>
              {d.dueAt ? <span className="text-sm text-fg-muted">{t('due', { when: f.date(new Date(d.dueAt)) })} · {d.regime}</span> : null}
            </div>
            {d.result?.blockedByLegalHold?.length ? <Banner tone="warning">{t('blocked')}</Banner> : null}
            {d.result?.retained?.length ? <Banner tone="info">{t('retained', { count: d.result.retained.length })}</Banner> : null}
            {d.status !== 'COMPLETED' && d.status !== 'REJECTED' ? (
              <div className="flex flex-wrap gap-2">
                {d.identityStatus !== 'VERIFIED' ? <Button size="sm" variant="secondary" onClick={() => verify.mutate({ id: d.id, status: 'VERIFIED' })}>{t('verify')}</Button> : null}
                {d.identityStatus !== 'FAILED' ? <Button size="sm" variant="ghost" onClick={() => verify.mutate({ id: d.id, status: 'FAILED' })}>{t('verifyFailed')}</Button> : null}
                {d.type === 'ACCESS' ? <Button size="sm" variant="primary" disabled={d.identityStatus !== 'VERIFIED' || !d.personId} loading={access.isPending} onClick={() => access.mutate(d.id)}>{t('fulfilAccess')}</Button> : null}
                {d.type === 'ERASURE' ? (
                  <Button
                    size="sm" variant="danger" disabled={d.identityStatus !== 'VERIFIED' || !d.personId} loading={erase.isPending}
                    onClick={async () => { if (await confirm({ title: t('eraseTitle'), description: t('eraseBody'), confirmLabel: t('fulfilErasure'), danger: true })) erase.mutate(d.id); }}
                  >
                    {t('fulfilErasure')}
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => setReject(d)}>{t('reject')}</Button>
              </div>
            ) : null}
            {d.status === 'COMPLETED' && d.type === 'ACCESS' ? <div><Button size="sm" variant="secondary" onClick={() => void downloadExport(d)}>{t('download')}</Button></div> : null}
            {d.certificateId ? <span className="font-mono text-xs text-fg-subtle">{t('certificate')}: {d.certificateId}</span> : null}
          </div>
        ))}
      </Card>

      <Dialog
        open={open} onOpenChange={setOpen} title={t('new')} closeLabel={t('close')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" loading={create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={t('type')}>{(id) => <Select id={id} value={form.type} onValueChange={(v) => setForm({ ...form, type: v })} options={['ACCESS', 'ERASURE'].map((x) => ({ value: x, label: t(`types.${x}`) }))} />}</Field>
          <Field label={t('personId')} hint={t('personIdHint')}>{(id) => <Input id={id} value={form.personId} onChange={(e) => setForm({ ...form, personId: e.target.value })} />}</Field>
          <Field label={t('requesterName')}>{(id) => <Input id={id} value={form.requesterName} onChange={(e) => setForm({ ...form, requesterName: e.target.value })} />}</Field>
          <Field label={t('requesterEmail')}>{(id) => <Input id={id} type="email" value={form.requesterEmail} onChange={(e) => setForm({ ...form, requesterEmail: e.target.value })} />}</Field>
          <Field label={t('regime')}>{(id) => <Select id={id} value={form.regime || 'default'} onValueChange={(v) => setForm({ ...form, regime: v === 'default' ? '' : v })} options={['default', 'NDPA', 'POPIA', 'KENYA_DPA'].map((x) => ({ value: x, label: x === 'default' ? t('regimeDefault') : x }))} />}</Field>
        </div>
      </Dialog>
      {reject ? (
        <Dialog
          open onOpenChange={(o) => !o && setReject(null)} title={t('reject')} closeLabel={t('close')}
          footer={<><Button variant="ghost" onClick={() => setReject(null)}>{t('cancel')}</Button><Button variant="danger" disabled={!reason.trim()} loading={rej.isPending} onClick={() => rej.mutate(reject)}>{t('reject')}</Button></>}
        >
          <Field label={t('rejectReason')}>{(id) => <Textarea id={id} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </Dialog>
      ) : null}
    </div>
  );
}
