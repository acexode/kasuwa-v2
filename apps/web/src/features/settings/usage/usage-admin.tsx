'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Banner, Button, DatePicker, Dialog, NumberInput, Select, Skeleton, Textarea } from '@kasuwa/ui';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { relBtn } from '@/features/relay/relay-ui';
import { Labelled, selectCls } from '../you-ui';
import { USAGE_METERS, type GrantInput } from './usage-admin.fixtures';
import { useUsageAdmin, useUsageRates } from './use-usage-admin';

const MIN_REASON = 5;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const inDays = (n: number) => isoDay(new Date(Date.now() + n * 86_400_000));
const endOfDay = (day: string) => new Date(`${day}T23:59:59`).toISOString();

/** Reason box shared by every admin change: it is what the audit log shows beside the entry. */
function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations('w24a.usage');
  return (
    <Labelled label={t('reason')} hint={t('reasonHint', { min: MIN_REASON })}>
      {(id) => <Textarea id={id} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />}
    </Labelled>
  );
}

const Footer = ({ label, disabled, busy, onClick }: { label: string; disabled: boolean; busy: boolean; onClick: () => void }) => (
  <Button variant="primary" disabled={disabled} loading={busy} onClick={onClick}>{label}</Button>
);

export function GrantCreditsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('w24a.usage');
  const { grant } = useUsageAdmin();
  const f = useFormat();
  const [kind, setKind] = useState<GrantInput['kind']>('compensation');
  const [amount, setAmount] = useState<number | null>(null);
  const [expires, setExpires] = useState(inDays(90));
  const [reason, setReason] = useState('');
  useEffect(() => { if (!open) { setAmount(null); setReason(''); } }, [open]);
  const valid = !!amount && amount > 0 && reason.trim().length >= MIN_REASON;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('grantTitle')} description={t('grantHelp')} closeLabel={t('close')}
      footer={<Footer label={t('grantAction')} disabled={!valid} busy={grant.isPending} onClick={() => grant.mutate({ kind, amount: amount ?? 0, expiresAt: expires ? endOfDay(expires) : undefined, reason: reason.trim() }, { onSuccess: () => { notify.success(t('granted')); onOpenChange(false); } })} />}>
      <div className="grid gap-4 md:grid-cols-2">
        <Labelled label={t('grantKind')}>{(id) => <Select id={id} className={selectCls} value={kind} onValueChange={(v) => setKind(v as GrantInput['kind'])} options={(['compensation', 'trial', 'topup', 'plan'] as const).map((k) => ({ value: k, label: t(`kinds.${k}`) }))} />}</Labelled>
        <Labelled label={t('grantAmount')}>{(id) => <NumberInput id={id} value={amount} onValueChange={setAmount} />}</Labelled>
        <Labelled label={t('expires')} hint={t('expiresHint')} className="md:col-span-2">{(id) => <DatePicker id={id} value={expires || null} onValueChange={(v) => setExpires(v ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} />}</Labelled>
        <div className="md:col-span-2"><ReasonField value={reason} onChange={setReason} /></div>
      </div>
    </Dialog>
  );
}

export function OverrideLimitDialog({ limit, onClose }: { limit: { id: string; metric: string; maxValue: number } | null; onClose: () => void }) {
  const t = useTranslations('w24a.usage');
  const tu = useTranslations('usage');
  const { override } = useUsageAdmin();
  const f = useFormat();
  const [max, setMax] = useState<number | null>(null);
  const [expires, setExpires] = useState(inDays(7));
  const [reason, setReason] = useState('');
  useEffect(() => { if (limit) { setMax(limit.maxValue); setExpires(inDays(7)); setReason(''); } }, [limit]);
  const valid = max !== null && max >= 0 && !!expires && reason.trim().length >= MIN_REASON;
  const name = limit ? (tu.has(`metrics.${limit.metric}`) ? tu(`metrics.${limit.metric}`) : limit.metric) : '';
  return (
    <Dialog open={!!limit} onOpenChange={(o) => { if (!o) onClose(); }} title={t('overrideTitle', { name })} description={t('overrideHelp')} closeLabel={t('close')}
      footer={<Footer label={t('overrideAction')} disabled={!valid} busy={override.isPending} onClick={() => limit && override.mutate({ limitId: limit.id, maxValue: max ?? 0, expiresAt: endOfDay(expires), reason: reason.trim() }, { onSuccess: () => { notify.success(t('overridden')); onClose(); } })} />}>
      <div className="grid gap-4 md:grid-cols-2">
        <Labelled label={t('overrideMax')} hint={limit ? t('currentLimit', { value: limit.maxValue.toLocaleString() }) : undefined}>{(id) => <NumberInput id={id} value={max} onValueChange={setMax} />}</Labelled>
        <Labelled label={t('overrideUntil')}>{(id) => <DatePicker id={id} value={expires || null} onValueChange={(v) => setExpires(v ?? '')} locale={f.locale} weekStartsOn={f.weekStartsOn} />}</Labelled>
        <div className="md:col-span-2"><ReasonField value={reason} onChange={setReason} /></div>
      </div>
    </Dialog>
  );
}

export function SetRatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('w24a.usage');
  const tu = useTranslations('usage');
  const rates = useUsageRates();
  const { setRates } = useUsageAdmin();
  const [table, setTable] = useState<Record<string, number | null>>({});
  const [price, setPrice] = useState<number | null>(100);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open && rates.data) { setTable(Object.fromEntries(USAGE_METERS.map((m) => [m, rates.data.rateTable[m] ?? 0]))); setPrice(rates.data.creditPriceMinor); setReason(''); }
  }, [open, rates.data]);
  const valid = price !== null && price > 0 && reason.trim().length >= MIN_REASON && USAGE_METERS.every((m) => (table[m] ?? 0) >= 0);
  const save = () => rates.data && setRates.mutate(
    { ...rates.data, rateTable: Object.fromEntries(USAGE_METERS.map((m) => [m, table[m] ?? 0])), creditPriceMinor: price ?? rates.data.creditPriceMinor, reason: reason.trim() },
    { onSuccess: () => { notify.success(t('ratesSaved')); onOpenChange(false); } },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('ratesTitle')} description={t('ratesHelp')} closeLabel={t('close')} size="lg"
      footer={<Footer label={t('ratesAction')} disabled={!valid} busy={setRates.isPending} onClick={save} />}>
      <div className="grid gap-4 md:grid-cols-2">
        {USAGE_METERS.map((m) => (
          <Labelled key={m} label={tu(`metrics.${m}`)} hint={t('perUnit')}>{(id) => <NumberInput id={id} value={table[m] ?? null} onValueChange={(v) => setTable({ ...table, [m]: v })} />}</Labelled>
        ))}
        <Labelled label={t('creditPrice', { currency: rates.data?.currency ?? 'NGN' })} hint={t('creditPriceHint')}>{(id) => <NumberInput id={id} value={price} onValueChange={setPrice} />}</Labelled>
        <div className="md:col-span-2"><ReasonField value={reason} onChange={setReason} /></div>
      </div>
    </Dialog>
  );
}

/** Read-only table of credit rates, with the admin's "Change rates" button. */
export function RatesCard({ admin, onEdit, className }: { admin: boolean; onEdit: () => void; className: string }) {
  const t = useTranslations('w24a.usage');
  const tu = useTranslations('usage');
  const locale = useLocale();
  const q = useUsageRates();
  const entries = USAGE_METERS.filter((m) => q.data && q.data.rateTable[m] !== undefined);
  return (
    <section className={className}>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="m-0 text-[18px] font-semibold">{t('ratesCard')}</h2>
          <span className="text-[13px] text-slate">{t('ratesCardHelp')}</span>
        </div>
        {admin ? <button type="button" className={relBtn} onClick={onEdit}>{t('changeRates')}</button> : null}
      </div>
      {q.isPending ? <Skeleton className="h-24 w-full" /> : entries.length === 0 ? <p className="m-0 text-[14px] text-slate">{t('ratesEmpty')}</p> : (
        <ul className="m-0 flex list-none flex-col p-0">
          {entries.map((m) => (
            <li key={m} className="flex items-center gap-3 border-t border-divider py-3 text-[14px] first:border-t-0">
              <span className="font-medium">{tu(`metrics.${m}`)}</span>
              <b className="ml-auto font-semibold tabular-nums">{q.data!.rateTable[m]!.toLocaleString(locale, { maximumFractionDigits: 4 })}</b>
              <span className="w-20 text-[13px] text-slate">{t('credits')}</span>
            </li>
          ))}
        </ul>
      )}
      {!admin ? <Banner tone="info">{t('adminOnly')}</Banner> : null}
    </section>
  );
}
