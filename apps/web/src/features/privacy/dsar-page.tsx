'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Button, CheckIcon, Dialog, EmptyState, Field, Input, PlusIcon, Select, Textarea, cn } from '@kasuwa/ui';
import { API_BASE, api, getAccessToken, getTenant } from '@/lib/api';
import { BodyRow, FilterChip, HeadRow, Pill, SearchBox, StatCards, type PillTone, type StatItem } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { outlineBtn } from '@/features/settings/layouts-portals/lp-ui';
import { AsideCard } from '@/features/settings/you-ui';
import { dayMonth, TableFrame } from '@/features/compliance/cp-ui';
import { useData, useDo } from '@/features/compliance/hooks';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';

export type Dsar = {
  id: string; personId: string | null; type: 'ACCESS' | 'ERASURE'; regime: string; status: string; identityStatus: string; requesterName: string | null;
  requesterEmail: string | null; receivedAt: string; dueAt: string | null; completedAt: string | null; notes: string | null; certificateId: string | null;
  clock: 'on_track' | 'due_soon' | 'overdue' | 'closed'; result: { retained?: unknown[]; blockedByLegalHold?: string[] } | null;
};

const DAY = 86_400_000;
const COLS = 'minmax(0,1.25fr) 96px minmax(0,1.15fr) 104px 72px minmax(0,1.1fr)';
const isOpen = (d: Pick<Dsar, 'status'>): boolean => d.status !== 'COMPLETED' && d.status !== 'REJECTED';
const who = (d: Dsar): string => d.requesterName ?? d.requesterEmail ?? d.id.slice(0, 8);

/** The four figures above the queue; pure so the arithmetic can be tested. */
export function dsarFigures(all: Dsar[], now = new Date()): { open: number; waiting: number; dueSoon: Dsar[]; avgDays: number | null; allowed: number; done: number; certs: number } {
  const open = all.filter(isOpen);
  const done = all.filter((d) => d.status === 'COMPLETED' && d.completedAt);
  const dueSoon = open.filter((d) => d.dueAt && Date.parse(d.dueAt) - now.getTime() <= 7 * DAY).sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
  const days = done.map((d) => (Date.parse(d.completedAt!) - Date.parse(d.receivedAt)) / DAY);
  const withDue = all.find((d) => d.dueAt);
  return {
    open: open.length,
    waiting: open.filter((d) => d.identityStatus !== 'VERIFIED').length,
    dueSoon,
    avgDays: days.length ? Math.max(0, Math.round(days.reduce((a, b) => a + b, 0) / days.length)) : null,
    allowed: withDue ? Math.round((Date.parse(withDue.dueAt!) - Date.parse(withDue.receivedAt)) / DAY) : 30,
    done: done.filter((d) => new Date(d.completedAt!).getFullYear() === now.getFullYear()).length,
    certs: all.filter((d) => d.certificateId).length,
  };
}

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

const Disc = ({ name }: { name: string }) => (
  <span aria-hidden className="inline-flex size-7 flex-none items-center justify-center rounded-full bg-divider text-[11px] font-semibold text-slate-strong">
    {name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]!.toUpperCase()).join('')}
  </span>
);

function Step({ n, done, title, sub }: { n: number; done: boolean; title: string; sub?: string }) {
  return (
    <li className="flex gap-3 border-t border-divider py-3 first:border-t-0 first:pt-0">
      <span aria-hidden className={cn('mt-0.5 inline-flex size-[22px] flex-none items-center justify-center rounded-full text-[12px] font-semibold', done ? 'bg-jade text-white' : 'bg-surface text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}>
        {done ? <CheckIcon size={12} /> : n}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[14px] font-semibold">{title}</span>
        {sub ? <span className="text-[12px] leading-normal text-slate">{sub}</span> : null}
      </span>
    </li>
  );
}

/** Data-subject requests: the queue with its statutory clock, and the steps to finish the selected one. */
export function DsarPage() {
  const t = useTranslations('settingsCompliance');
  const tp = useTranslations('privacy');
  const locale = useLocale();
  const confirm = useConfirm();
  const queue = useData<Dsar[]>('/privacy/dsar');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('open');
  const [type, setType] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ type: 'ACCESS', personId: '', requesterName: '', requesterEmail: '', regime: '' });
  const [reject, setReject] = useState<Dsar | null>(null);
  const [reason, setReason] = useState('');

  const emailBad = form.requesterEmail.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.requesterEmail.trim());
  const canCreate = !emailBad && !!(form.personId.trim() || form.requesterName.trim() || form.requesterEmail.trim());
  const create = useDo(
    () => api.post('/privacy/dsar', { type: form.type, personId: form.personId || undefined, requesterName: form.requesterName || undefined, requesterEmail: form.requesterEmail || undefined, regime: form.regime || undefined }),
    { success: tp('created'), onDone: () => { setOpen(false); setForm({ ...form, personId: '', requesterName: '', requesterEmail: '' }); } },
  );
  const verify = useDo((v: { id: string; status: string }) => api.post(`/privacy/dsar/${v.id}/identity`, { status: v.status }));
  const access = useDo((id: string) => api.post(`/privacy/dsar/${id}/fulfil-access`), { success: tp('accessDone') });
  const erase = useDo((id: string) => api.post(`/privacy/dsar/${id}/fulfil-erasure`, {}), { success: tp('erasureDone') });
  const rej = useDo((d: Dsar) => api.post(`/privacy/dsar/${d.id}/reject`, { reason }), { onDone: () => { setReject(null); setReason(''); } });

  const all = useMemo(() => queue.data ?? [], [queue.data]);
  const fig = useMemo(() => dsarFigures(all), [all]);
  const rows = all.filter((d) => (status === 'all' || (status === 'open' ? isOpen(d) : d.status === status)) && (!type || d.type === type) && (!search || `${who(d)} ${d.requesterEmail ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const sel = all.find((d) => d.id === picked) ?? rows[0] ?? null;
  const day = (iso: string | null) => (iso ? dayMonth(iso, locale) : '—');
  const next = fig.dueSoon[0];

  const tiles: StatItem[] = [
    { key: 'open', label: t('dsar.open'), value: queue.data ? fig.open : '—', sub: t('dsar.openSub', { count: fig.waiting }) },
    { key: 'due', label: t('dsar.due'), value: queue.data ? fig.dueSoon.length : '—', sub: next ? t('dsar.dueSub', { who: who(next), type: tp(`types.${next.type}`).toLowerCase() }) : t('dsar.dueNone'), attention: fig.dueSoon.length > 0 },
    { key: 'avg', label: t('dsar.avg'), value: fig.avgDays === null ? '—' : t('dsar.days', { count: fig.avgDays }), sub: t('dsar.avgSub', { count: fig.allowed }) },
    { key: 'done', label: t('dsar.done', { year: new Date().getFullYear() }), value: queue.data ? fig.done : '—', sub: t('dsar.doneSub', { count: fig.certs }) },
  ];
  const statusOpts = [
    { value: 'open', label: t('dsar.statusOpen') },
    ...['RECEIVED', 'VERIFYING', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'].map((s) => ({ value: s, label: tp(`status.${s}`) })),
    { value: 'all', label: tp('all') },
  ];
  const identityTone = (s: string): PillTone => (s === 'VERIFIED' ? 'jade' : s === 'FAILED' ? 'critical' : 'champagne');
  const identityLabel = (s: string) => (['VERIFIED', 'FAILED'].includes(s) ? tp(`identity.${s}`) : t('dsar.waiting'));
  const progress = (d: Dsar) => (d.result?.blockedByLegalHold?.length ? t('dsar.progress.HOLD') : t(`dsar.progress.${d.status}`, { count: d.result?.retained?.length ?? 0 }));

  const aside = sel ? (
    <AsideCard title={`${who(sel)} · ${tp(`types.${sel.type}`)}`}>
      <ul className="m-0 flex list-none flex-col p-0">
        <Step n={1} done={sel.identityStatus === 'VERIFIED'} title={sel.identityStatus === 'VERIFIED' ? t('dsar.steps.identityDone') : t('dsar.steps.identity')} sub={sel.identityStatus === 'FAILED' ? t('dsar.steps.identityFailed') : sel.identityStatus === 'VERIFIED' ? t('dsar.steps.identityDoneSub') : t('dsar.steps.identitySub')} />
        <Step n={2} done={!!sel.personId} title={sel.personId ? t('dsar.steps.found') : t('dsar.steps.find')} sub={sel.personId ? t('dsar.steps.foundSub') : t('dsar.steps.findSub')} />
        <Step n={3} done={sel.status === 'COMPLETED'} title={t('dsar.steps.review')} sub={sel.result?.blockedByLegalHold?.length ? tp('blocked') : sel.result?.retained?.length ? tp('retained', { count: sel.result.retained.length }) : t('dsar.steps.reviewSub')} />
        <Step n={4} done={sel.status === 'COMPLETED'} title={sel.type === 'ERASURE' ? t('dsar.steps.erase') : t('dsar.steps.export')} sub={sel.certificateId ? `${tp('certificate')}: ${sel.certificateId.slice(0, 8)}` : sel.type === 'ERASURE' ? t('dsar.steps.eraseSub') : t('dsar.steps.exportSub')} />
      </ul>
      {isOpen(sel) ? (
        <div className="flex flex-col gap-2">
          {sel.identityStatus !== 'VERIFIED' ? (
            <Button variant="primary" className="w-full" loading={verify.isPending} onClick={() => verify.mutate({ id: sel.id, status: 'VERIFIED' })}>{tp('verify')}</Button>
          ) : sel.type === 'ACCESS' ? (
            <Button variant="primary" className="w-full" disabled={!sel.personId} loading={access.isPending} onClick={() => access.mutate(sel.id)}>{tp('fulfilAccess')}</Button>
          ) : (
            <Button variant="primary" className="w-full" disabled={!sel.personId} loading={erase.isPending} onClick={async () => { if (await confirm({ title: tp('eraseTitle'), description: tp('eraseBody'), confirmLabel: tp('fulfilErasure'), danger: true })) erase.mutate(sel.id); }}>{tp('fulfilErasure')}</Button>
          )}
          <div className="flex gap-2">
            {sel.identityStatus !== 'FAILED' ? <Button variant="ghost" className="flex-1" onClick={() => verify.mutate({ id: sel.id, status: 'FAILED' })}>{tp('verifyFailed')}</Button> : null}
            <Button variant="ghost" className="flex-1" onClick={() => setReject(sel)}>{tp('reject')}</Button>
          </div>
        </div>
      ) : sel.status === 'COMPLETED' && sel.type === 'ACCESS' ? (
        <Button variant="secondary" className="w-full" onClick={() => void downloadExport(sel)}>{tp('download')}</Button>
      ) : null}
    </AsideCard>
  ) : undefined;

  return (
    <SettingsPage
      title={t('dsar.title')}
      description={t('dsar.description')}
      aside={aside}
      actions={<button type="button" className={outlineBtn.replace('h-8', 'h-9')} onClick={() => setOpen(true)}><PlusIcon size={16} aria-hidden />{t('dsar.log')}</button>}
    >
      <StatCards items={tiles} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('dsar.find')} className="!w-[264px]" />
        <FilterChip label={t('dsar.statusLabel')} value={status} options={statusOpts} onChange={(v) => setStatus(v || 'open')} prefix={false} idle={t('dsar.statusOpen')} />
        <FilterChip label={t('dsar.type')} value={type} options={['ACCESS', 'ERASURE'].map((x) => ({ value: x, label: tp(`types.${x}`) }))} onChange={setType} anyLabel={tp('all')} />
      </div>
      <TableFrame>
        <HeadRow cols={COLS}>
          <span>{t('dsar.cols.person')}</span><span>{t('dsar.cols.asks')}</span><span>{t('dsar.cols.received')}</span><span>{t('dsar.cols.identity')}</span><span>{t('dsar.cols.due')}</span><span>{t('dsar.cols.progress')}</span>
        </HeadRow>
        {queue.data && rows.length === 0 ? <EmptyState title={tp('empty')} /> : null}
        {rows.map((d) => (
          <BodyRow key={d.id} cols={COLS} min={56} onClick={() => setPicked(d.id)} className={cn('cursor-pointer', sel?.id === d.id ? 'bg-jade-tint/60' : 'hover:bg-surface-sunken')}>
            <span className="flex min-w-0 items-center gap-3"><Disc name={who(d)} /><button type="button" aria-label={t('dsar.select', { name: who(d) })} aria-pressed={sel?.id === d.id} className="min-w-0 truncate border-0 bg-transparent p-0 text-left font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => setPicked(d.id)}>{who(d)}</button></span>
            <Pill tone="neutral" className="!h-[22px] !rounded-tag !font-medium">{tp(`types.${d.type}`)}</Pill>
            <span className="text-slate-strong">{d.requesterEmail ? t('dsar.emailTo', { email: d.requesterEmail }) : '—'}</span>
            <Pill tone={identityTone(d.identityStatus)} className="!rounded-full">{identityLabel(d.identityStatus)}</Pill>
            <span className={cn('tabular-nums', d.clock === 'overdue' ? 'font-semibold text-status-critical-text' : d.clock === 'due_soon' ? 'font-semibold text-champagne-text' : 'text-slate-strong')}>{day(d.dueAt)}</span>
            <span className="text-[13px] leading-snug text-slate-strong">{progress(d)}</span>
          </BodyRow>
        ))}
      </TableFrame>

      <Dialog
        open={open} onOpenChange={setOpen} title={tp('new')} closeLabel={tp('close')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{tp('cancel')}</Button><Button variant="primary" disabled={!canCreate} loading={create.isPending} onClick={() => create.mutate(undefined)}>{tp('create')}</Button></>}
      >
        <div className="flex flex-col gap-3">
          <Field label={tp('type')}>{(id) => <Select id={id} value={form.type} onValueChange={(v) => setForm({ ...form, type: v })} options={['ACCESS', 'ERASURE'].map((x) => ({ value: x, label: tp(`types.${x}`) }))} />}</Field>
          <Field label={tp('personId')} hint={tp('personIdHint')}>{(id) => <Input id={id} value={form.personId} onChange={(e) => setForm({ ...form, personId: e.target.value })} />}</Field>
          <Field label={tp('requesterName')}>{(id) => <Input id={id} value={form.requesterName} onChange={(e) => setForm({ ...form, requesterName: e.target.value })} />}</Field>
          <Field label={tp('requesterEmail')} error={emailBad ? tp('requesterEmailInvalid') : undefined}>{(id) => <Input id={id} type="email" value={form.requesterEmail} onChange={(e) => setForm({ ...form, requesterEmail: e.target.value })} />}</Field>
          <Field label={tp('regime')}>{(id) => <Select id={id} value={form.regime || 'default'} onValueChange={(v) => setForm({ ...form, regime: v === 'default' ? '' : v })} options={['default', 'NDPA', 'POPIA', 'KENYA_DPA'].map((x) => ({ value: x, label: x === 'default' ? tp('regimeDefault') : x }))} />}</Field>
        </div>
      </Dialog>
      {reject ? (
        <Dialog
          open onOpenChange={(o) => !o && setReject(null)} title={tp('reject')} closeLabel={tp('close')}
          footer={<><Button variant="ghost" onClick={() => setReject(null)}>{tp('cancel')}</Button><Button variant="danger" disabled={!reason.trim()} loading={rej.isPending} onClick={() => rej.mutate(reject)}>{tp('reject')}</Button></>}
        >
          <Field label={tp('rejectReason')}>{(id) => <Textarea id={id} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </Dialog>
      ) : null}
    </SettingsPage>
  );
}
