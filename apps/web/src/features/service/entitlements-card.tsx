'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Banner, DatePicker, PlusIcon, Select, Sheet, Skeleton } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { btnSecondary32 } from '@/features/channels/ch-ui';
import { DCard, linkBtn } from '@/features/relay/detail-ui';
import { Meter, Pill, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { Labelled, YouInput, selectCls } from '@/features/settings/you-ui';
import { entitlementState, useEntitlements, type Entitlement, type EntitlementInput } from './use-entitlements';

const STATE_TONE: Record<ReturnType<typeof entitlementState>, PillTone> = { active: 'jade', expired: 'neutral', usedUp: 'critical', off: 'neutral' };
const meterTone = (pct: number) => (pct >= 100 ? 'bg-status-critical' : pct >= 80 ? 'bg-champagne' : 'bg-jade');

function AddSheet({ companyId, open, onOpenChange, onAdd, slaPolicies }: { companyId: string; open: boolean; onOpenChange: (o: boolean) => void; onAdd: (i: EntitlementInput) => Promise<Entitlement>; slaPolicies: { id: string; name: string }[] }) {
  const t = useTranslations('w24b.ent');
  const f = useFormat();
  const [plan, setPlan] = useState('');
  const [kind, setKind] = useState<Entitlement['kind']>('cases');
  const [total, setTotal] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [sla, setSla] = useState('none');
  const [busy, setBusy] = useState(false);
  const needsTotal = kind !== 'unlimited';
  const valid = !!plan.trim() && (!needsTotal || Number(total) > 0) && (!starts || !ends || starts <= ends);
  const save = async () => {
    setBusy(true);
    try {
      await onAdd({ companyId, planName: plan.trim(), kind, total: needsTotal ? Number(total) : null, startsOn: starts || null, endsOn: ends || null, slaPolicyId: sla === 'none' ? null : sla });
      notify.success(t('added'));
      setPlan(''); setTotal(''); setStarts(''); setEnds(''); setSla('none'); setKind('cases');
      onOpenChange(false);
    } catch (e) { notify.error(e); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('add')} subtitle={t('addHint')} closeLabel={t('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!valid || busy} onClick={() => void save()}>{t('save')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('plan')}>{(id) => <YouInput id={id} value={plan} onChange={(e) => setPlan(e.target.value)} placeholder={t('planPlaceholder')} />}</Labelled>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Labelled label={t('kind')}>{(id) => <Select id={id} className={selectCls} value={kind} options={(['cases', 'hours', 'unlimited'] as const).map((k) => ({ value: k, label: t(`kinds.${k}`) }))} onValueChange={(v) => setKind(v as Entitlement['kind'])} />}</Labelled>
          {needsTotal && <Labelled label={t('total', { unit: t(`unit.${kind as 'cases' | 'hours'}`) })}>{(id) => <YouInput id={id} inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^\d.]/g, ''))} />}</Labelled>}
        </div>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Labelled label={t('starts')}>{(id) => <DatePicker id={id} value={starts || null} onValueChange={(d) => setStarts(d ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={t('starts')} />}</Labelled>
          <Labelled label={t('ends')}>{(id) => <DatePicker id={id} value={ends || null} onValueChange={(d) => setEnds(d ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} placeholder={t('ends')} />}</Labelled>
        </div>
        <Labelled label={t('sla')} hint={t('slaHint')}>{(id) => <Select id={id} className={selectCls} value={sla} options={[{ value: 'none', label: t('noSla') }, ...slaPolicies.map((p) => ({ value: p.id, label: p.name }))]} onValueChange={setSla} />}</Labelled>
      </div>
    </Sheet>
  );
}

function PlanRow({ e, canConsume, onConsume, today }: { e: Entitlement; canConsume: boolean; onConsume: (id: string, amount: number) => Promise<Entitlement>; today: string }) {
  const t = useTranslations('w24b.ent');
  const f = useFormat();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('1');
  const [busy, setBusy] = useState(false);
  const state = entitlementState(e, today);
  const pct = e.total ? (e.used / e.total) * 100 : 0;
  const unit = e.kind === 'unlimited' ? '' : t(`unit.${e.kind}`);
  const can = canConsume && state === 'active' && e.kind !== 'unlimited';
  const go = async () => {
    setBusy(true);
    try { await onConsume(e.id, Number(amount)); notify.success(t('consumed', { amount, unit })); setOpen(false); setAmount('1'); } catch (err) { notify.error(err); } finally { setBusy(false); }
  };
  return (
    <li className="flex flex-col gap-2 border-t border-divider py-3 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{e.planName}</span>
        <Pill tone={STATE_TONE[state]}>{t(`state.${state}`)}</Pill>
      </div>
      {e.kind === 'unlimited' ? (
        <span className="text-[13px] text-slate-strong">{t('unlimited')}</span>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <Meter pct={pct} tone={meterTone(pct)} />
            <span className="whitespace-nowrap text-[13px] tabular-nums text-slate-strong">{t('usedOf', { used: e.used, total: e.total ?? 0, unit })}</span>
          </div>
        </>
      )}
      <div className="flex flex-col items-start gap-1 text-[12.5px] text-slate">
        <span className="whitespace-nowrap">{e.endsOn ? t('validUntil', { date: f.date(`${e.endsOn}T12:00:00Z`) }) : t('noEnd')}</span>
        {can && !open && <button type="button" className={`${linkBtn} -ml-2`}onClick={() => setOpen(true)}>{t('consume')}</button>}
      </div>
      {open && (
        <div className="flex items-center gap-2">
          <input aria-label={t('amount', { unit })} inputMode="decimal" value={amount} onChange={(ev) => setAmount(ev.target.value.replace(/[^\d.]/g, ''))} className="h-8 w-20 rounded-[8px] bg-transparent px-2.5 text-[13px] tabular-nums shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none focus-visible:ring-2 focus-visible:ring-focus" />
          <span className="text-[13px] text-slate">{unit}</span>
          <span className="flex-1" />
          <button type="button" className={btnSecondary32} onClick={() => setOpen(false)}>{t('cancel')}</button>
          <button type="button" className={relPrimary} disabled={!(Number(amount) > 0) || busy} onClick={() => void go()}>{t('use')}</button>
        </div>
      )}
    </li>
  );
}

/**
 * Support plans of an account. On a ticket (`ticketId` set) agents can book usage against a plan; on the account page it is
 * the list with an "Add plan" action for service admins. `aside` drops the card frame for the record page's context column.
 */
export function EntitlementsCard({ companyId, ticketId, variant = 'card' }: { companyId: string | null; ticketId?: string; variant?: 'card' | 'aside' }) {
  const t = useTranslations('w24b.ent');
  const api = useEntitlements(companyId);
  const [adding, setAdding] = useState(false);
  const list = api.entitlements.data;
  const today = new Date().toISOString().slice(0, 10);
  const add = api.canAdd && companyId ? <button type="button" className={linkBtn} onClick={() => setAdding(true)}><PlusIcon size={16} strokeWidth={2} aria-hidden />{t('add')}</button> : null;

  let body: ReactNode;
  if (!companyId) body = <p className="m-0 py-1 text-md text-slate-strong">{t('noAccount')}</p>;
  else if (api.entitlements.isError) body = <Banner tone="danger" title={t('loadFailed')}>{t('loadFailedHint')}</Banner>;
  else if (api.entitlements.isLoading || !list) body = <Skeleton className="h-20" />;
  else if (list.length === 0) body = <p className="m-0 py-1 text-md text-slate-strong">{t('empty')}</p>;
  else body = <ul className="m-0 flex list-none flex-col p-0" aria-label={t('title')}>{list.map((e) => <PlanRow key={e.id} e={e} today={today} canConsume={!!ticketId} onConsume={api.consume} />)}</ul>;

  const sheet = companyId ? <AddSheet companyId={companyId} open={adding} onOpenChange={setAdding} onAdd={api.add} slaPolicies={api.slaPolicies} /> : null;
  if (variant === 'aside') {
    return (
      <section aria-label={t('title')} className="mb-4 flex flex-col gap-2" data-testid="entitlements">
        <div className="flex items-center justify-between"><span className="text-[16px] font-semibold">{t('title')}</span>{add}</div>
        {body}
        {sheet}
      </section>
    );
  }
  return (
    <DCard title={t('title')} gap={2} action={add ?? undefined}>
      {body}
      {sheet}
    </DCard>
  );
}
