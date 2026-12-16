'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Dialog, Field, NumberInput, PlusIcon, Select } from '@kasuwa/ui';
import { api, ApiError } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { Meter, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '../chrome';
import { InvoicesSection, PlanSection, TopUpDialog, useBilling } from './billing-sections';
import { useData, type Member } from '../security/use-s1';
import { useSettingsFlags } from '../nav/use-flags';
import { AsideNote } from '../you-ui';
import { GrantCreditsDialog, OverrideLimitDialog, RatesCard, SetRatesDialog } from './usage-admin';

type Balance = { balance: number; currency: string; creditPriceMinor?: number; valueMinor: number; grants: Array<{ id: string; kind: string; amount: string; remaining: string; expires_at: string | null }> };
type Summary = { byKind: Array<{ kind: string; quantity: string; credits: string; events: string }>; byMember: Array<{ member_id: string; credits: string; events: string }> };
type Limit = { id: string; kind: 'rate' | 'quota' | 'stock'; metric: string; subjectType: string; windowUnit: string | null; maxValue: number };
type Overview = { members: number; invited: number; storageBytes: number; emails: number; chats: number; periodStart: string };

const card = 'flex min-w-0 flex-col gap-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]';
const GB = 1024 ** 3;

/** "18.4 GB" / "312 MB" from a byte count. */
export function bytesLabel(bytes: number, locale: string): string {
  const n = (v: number, d: number) => v.toLocaleString(locale, { maximumFractionDigits: d });
  if (bytes >= GB) return `${n(bytes / GB, 1)} GB`;
  if (bytes >= 1024 ** 2) return `${n(bytes / 1024 ** 2, 0)} MB`;
  if (bytes >= 1024) return `${n(bytes / 1024, 0)} KB`;
  return `${n(bytes, 0)} B`;
}

/** One usage line: label and figure above a bar. The bar only shows when a limit gives it a scale. */
function MeterRow({ label, value, max, maxLabel, note }: { label: string; value: string; max?: number; maxLabel?: string; note?: string }) {
  const t = useTranslations('w20b');
  const pct = max ? Math.min(100, (parseFloat(value.replace(/[^\d.]/g, '')) / max) * 100) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-[14px]">
        <span className="font-medium">{label}</span>
        <span><b className="font-semibold tabular-nums">{value}</b>{maxLabel ? <span className="text-slate"> {t('usage.of', { max: maxLabel })}</span> : null}</span>
      </div>
      {pct !== null ? <span role="meter" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="flex"><Meter pct={pct} tone={pct >= 80 ? 'bg-champagne' : 'bg-jade'} height={6} /></span> : null}
      {note ? <span className={`text-[12px] ${pct !== null && pct >= 80 ? 'text-champagne-text' : 'text-slate'}`}>{note}</span> : null}
    </div>
  );
}

const METERED = ['ai_tokens', 'ai_call', 'agent_run', 'api_request', 'email_sent'];

export function UsagePage() {
  const t = useTranslations('usage');
  const tn = useTranslations('w20b');
  const tw = useTranslations('w24a');
  const locale = useLocale();
  const fmt = useFormat();
  const qc = useQueryClient();
  const balance = useQuery({ queryKey: ['usage', 'balance'], queryFn: async () => (await api.get<ItemResponse<Balance>>('/usage/balance')).data });
  const summary = useQuery({ queryKey: ['usage', 'summary'], queryFn: async () => (await api.get<ItemResponse<Summary>>('/usage/summary')).data });
  const limits = useQuery({ queryKey: ['usage', 'limits'], queryFn: async () => (await api.get<ItemResponse<Limit[]>>('/usage/limits')).data });
  const overview = useQuery({ queryKey: ['usage', 'overview'], queryFn: async () => (await api.get<ItemResponse<Overview>>('/usage/overview')).data });
  const members = useData<Member[]>('/members/admin');
  const billing = useBilling();
  const flags = useSettingsFlags();
  const admin = flags === null || flags.has('BILLING'); // W24-A: grant, rates and override are admin only; the API stays the real check
  const [grantOpen, setGrantOpen] = useState(false);
  const [ratesOpen, setRatesOpen] = useState(false);
  const [overriding, setOverriding] = useState<Limit | null>(null);
  const forbidden = [balance.error, summary.error, limits.error].some((e) => e instanceof ApiError && e.isForbidden);
  const num = (v: string | number) => Number(v).toLocaleString(locale, { maximumFractionDigits: 2 });

  const [kind, setKind] = useState<Limit['kind']>('quota');
  const [metric, setMetric] = useState('ai_tokens');
  const [windowUnit, setWindowUnit] = useState('month');
  const [max, setMax] = useState<number | null>(100000);
  const [limitOpen, setLimitOpen] = useState(false);
  const [topOpen, setTopOpen] = useState(false);
  const addLimit = useMutation({
    mutationFn: () => api.put('/usage/limits', { kind, metric, subjectType: 'tenant', windowUnit: kind === 'stock' ? null : windowUnit, maxValue: max ?? 0 }),
    onSuccess: () => { setLimitOpen(false); return qc.invalidateQueries({ queryKey: ['usage', 'limits'] }); },
    onError: (e) => notify.error(e),
  });
  const removeLimit = useMutation({ mutationFn: (id: string) => api.delete(`/usage/limits/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['usage', 'limits'] }) });
  const kinds = summary.data?.byKind ?? [];
  const limitFor = (metricName: string) => (limits.data ?? []).find((l) => l.metric === metricName && l.kind === 'quota');
  const seatLimit = (limits.data ?? []).find((l) => l.metric === 'seats' && l.kind === 'stock');
  const o = overview.data;
  const nameOf = (id: string) => { const m = (members.data ?? []).find((x) => x.id === id); return m ? m.name || m.email : id.startsWith('0000') ? tn('usage.system') : id.slice(0, 8); };
  const initialsOf = (n: string) => n.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();
  const period = o ? new Date(o.periodStart + 'T00:00:00').toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short' }) : '';
  const today = new Date().toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short' });

  return (
    <SettingsPage wide title={t('title')} description={tn('usage.description')}>
      {forbidden ? <Banner tone="warning">{t('noBilling')}</Banner> : null}

      <PlanSection sub={billing.sub.data} plans={billing.plans.data} />

      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] items-start gap-5 max-xl:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-5">
          <section className={card}>
            <div className="flex flex-col gap-0.5">
              <h2 className="m-0 text-[18px] font-semibold">{tn('usage.thisMonth')}</h2>
              {o ? <span className="text-[13px] text-slate">{tn('usage.period', { from: period, to: today })}</span> : null}
            </div>
            {o ? (
              <>
                <MeterRow label={tn('usage.members')} value={num(o.members)} max={seatLimit?.maxValue} maxLabel={seatLimit ? num(seatLimit.maxValue) : undefined} note={o.invited ? tn('usage.invited', { count: o.invited }) : undefined} />
                <MeterRow label={tn('usage.emails')} value={num(o.emails)} />
                <MeterRow label={tn('usage.chats')} value={num(o.chats)} />
                <MeterRow label={tn('usage.storage')} value={bytesLabel(o.storageBytes, locale)} />
              </>
            ) : <p className="m-0 text-[14px] text-slate">{t('empty')}</p>}
            {kinds.map((r) => {
              const lim = limitFor(r.kind);
              const pct = lim ? Math.round((Number(r.credits) / lim.maxValue) * 100) : null;
              return <MeterRow key={r.kind} label={r.kind} value={num(r.credits)} max={lim?.maxValue} maxLabel={lim ? num(lim.maxValue) : undefined} note={pct !== null && pct >= 80 ? tn('usage.nearLimit', { pct }) : tn('usage.events', { n: num(r.events) })} />;
            })}
          </section>

          <section className={card}>
            <div className="flex items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <h2 className="m-0 text-[18px] font-semibold">{t('limits')}</h2>
                <span className="text-[13px] text-slate">{tn('usage.limitsHelp')}</span>
              </div>
              <button type="button" className={`${relBtn} !border-0 !bg-transparent`} onClick={() => setLimitOpen(true)}><PlusIcon size={14} aria-hidden />{tn('usage.addLimit')}</button>
            </div>
            {(limits.data ?? []).length === 0 ? <p className="m-0 text-[14px] text-slate">{t('noLimits')}</p> : null}
            <ul className="m-0 flex list-none flex-col p-0">
              {(limits.data ?? []).map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 border-t border-divider py-3 text-[14px]">
                  <span className="font-medium">{t.has(`metrics.${l.metric}`) ? t(`metrics.${l.metric}`) : l.metric}</span>
                  <span className="text-slate">{l.kind} · {l.subjectType} · {l.windowUnit ?? '—'}</span>
                  <b className="ml-auto font-semibold tabular-nums">{num(l.maxValue)}</b>
                  {admin ? <Button size="sm" variant="ghost" onClick={() => setOverriding(l)}>{tw('usage.override')}</Button> : null}
                  <Button size="sm" variant="ghost" onClick={() => removeLimit.mutate(l.id)}>{t('remove')}</Button>
                </li>
              ))}
            </ul>
          </section>

          <RatesCard className={card} admin={admin} onEdit={() => setRatesOpen(true)} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <section className={card}>
            <div className="flex items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <h2 className="m-0 text-[18px] font-semibold">{tn('usage.wallet')}</h2>
                <span className="text-[13px] text-slate">{tn('usage.walletHelp')}</span>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                {admin ? <button type="button" className={relBtn} onClick={() => setGrantOpen(true)}>{tw('usage.grant')}</button> : null}
                <button type="button" className={relBtn} onClick={() => setTopOpen(true)}><PlusIcon size={14} aria-hidden />{tn('usage.topUp')}</button>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[32px] leading-tight font-semibold tracking-[-0.02em] tabular-nums" data-testid="balance">{num(balance.data?.balance ?? 0)}</span>
              <span className="text-[13px] text-slate-strong">{tn('usage.credits')}{balance.data ? ` · ${t('value', { amount: fmt.money({ amountMinor: String(balance.data.valueMinor), currencyCode: balance.data.currency }) })}` : ''}</span>
            </div>
          </section>

          <section className={card}>
            <div className="flex flex-col gap-0.5">
              <h2 className="m-0 text-[18px] font-semibold">{tn('usage.whoUsed')}</h2>
              <span className="text-[13px] text-slate">{tn('usage.whoUsedHelp')}</span>
            </div>
            {(summary.data?.byMember ?? []).length === 0 ? <p className="m-0 text-[14px] text-slate">{t('empty')}</p> : null}
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {(summary.data?.byMember ?? []).slice(0, 4).map((r) => (
                <li key={r.member_id} className="flex items-center gap-3 text-[14px]">
                  <span aria-hidden className="inline-flex size-7 flex-none items-center justify-center rounded-full bg-seg-track text-[11px] font-semibold text-slate-strong">{initialsOf(nameOf(r.member_id))}</span>
                  <span className="min-w-0 flex-1 truncate">{nameOf(r.member_id)}</span>
                  <b className="font-semibold tabular-nums">{num(r.credits)}</b>
                </li>
              ))}
            </ul>
          </section>

          <InvoicesSection invoices={billing.invoices} />
        </div>
      </div>

      <AsideNote>{tn('usage.note')}</AsideNote>

      <GrantCreditsDialog open={grantOpen} onOpenChange={setGrantOpen} />
      <SetRatesDialog open={ratesOpen} onOpenChange={setRatesOpen} />
      <OverrideLimitDialog limit={overriding} onClose={() => setOverriding(null)} />
      <TopUpDialog open={topOpen} onOpenChange={setTopOpen} creditPriceMinor={balance.data?.creditPriceMinor ?? 100} currency={balance.data?.currency ?? 'NGN'} />

      <Dialog open={limitOpen} onOpenChange={setLimitOpen} title={tn('usage.addLimit')}
        footer={<button type="button" className={relPrimary} disabled={!metric || max == null || max < 0 || addLimit.isPending} onClick={() => addLimit.mutate()}>{t('addLimit')}</button>}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('limitKind')}>{(id) => <Select id={id} value={kind} onValueChange={(v) => { const k = v as Limit['kind']; setKind(k); setMetric((m) => (k === 'stock' ? 'seats' : m === 'seats' ? 'ai_tokens' : m)); }} options={[{ value: 'rate', label: 'rate' }, { value: 'quota', label: 'quota' }, { value: 'stock', label: 'stock' }]} />}</Field>
          {/* Only metrics the app actually checks are offered, so a limit can never be set on something nothing counts. */}
          <Field label={t('metric')}>{(id) => <Select id={id} value={metric} onValueChange={setMetric} options={(kind === 'stock' ? ['seats'] : METERED).map((m) => ({ value: m, label: t(`metrics.${m}`) }))} />}</Field>
          <Field label={t('window')}>{(id) => <Select id={id} value={windowUnit} onValueChange={setWindowUnit} options={['second', 'minute', 'hour', 'day', 'week', 'month'].map((v) => ({ value: v, label: v }))} />}</Field>
          <Field label={t('max')}>{(id) => <NumberInput id={id} value={max} onValueChange={setMax} />}</Field>
        </div>
      </Dialog>
    </SettingsPage>
  );
}
