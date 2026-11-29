'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, EmptyState, Field, Input, Select, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useCommerceAction, useCommerceGet } from '@/features/catalog/commerce';
import { Crumbs, Pill, RelayHeader, RelayPage, SideCard } from '@/features/relay/relay-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import type { Settlement } from './types';
import { providerLabel } from './util';

type Provider = { provider: string; configured: boolean; isActive: boolean; publicKey: string | null; feePercentBps: number; feeFlatMinor: string; feeCapMinor: string | null };
type SettlementRow = Settlement & { timeZone: string };
const PROVIDERS = ['paystack', 'flutterwave', 'log'] as const;

/** Major units typed by an admin ("1.5", "100") to whole minor units; null for anything that is not a plain non-negative number. */
const toMinor = (v: string): number | null => (/^\d+(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v) * 100) : null);
const fromMinor = (m: string | null | undefined): string => (m ? String(Number(m) / 100) : '');

/** Settings → Payments: gateway keys, fee terms and the settlement account. Admins only; the working Payments page only shows connection status. */
export function SettingsPaymentsPage() {
  const t = useTranslations('payments');
  const f = useFormat();
  const profile = useMyProfile();
  const isAdmin = profile.data?.permissionFlags.includes('COMMERCE_ADMIN') ?? false;
  const providers = useCommerceGet<Provider[]>('/payments/providers', isAdmin);
  const settlement = useCommerceGet<SettlementRow | null>('/payments/settlement', isAdmin);
  const [provider, setProvider] = useState<string>('paystack');
  const [secret, setSecret] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const save = useCommerceAction(() => api.put(`/payments/providers/${provider}`, { secret, publicKey: publicKey || undefined }), { success: t('settings.saved'), onDone: () => { setSecret(''); setPublicKey(''); } });
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  // Fee terms of the provider picked in the fees card.
  const [feeProvider, setFeeProvider] = useState<string>('paystack');
  const [pct, setPct] = useState('');
  const [flat, setFlat] = useState('');
  const [cap, setCap] = useState('');
  const row = providers.data?.find((x) => x.provider === feeProvider);
  useEffect(() => {
    setPct(row?.feePercentBps ? String(row.feePercentBps / 100) : '');
    setFlat(row && row.feeFlatMinor !== '0' ? fromMinor(row.feeFlatMinor) : '');
    setCap(row ? fromMinor(row.feeCapMinor) : '');
  }, [row?.feePercentBps, row?.feeFlatMinor, row?.feeCapMinor, feeProvider]);
  const pctBps = pct.trim() === '' ? 0 : /^\d+(\.\d{1,2})?$/.test(pct.trim()) && Number(pct) <= 100 ? Math.round(Number(pct) * 100) : null;
  const flatMinor = flat.trim() === '' ? 0 : toMinor(flat);
  const capMinor = cap.trim() === '' ? null : toMinor(cap);
  const feesValid = pctBps !== null && flatMinor !== null && (cap.trim() === '' || capMinor !== null);
  const saveFees = useCommerceAction(() => api.put(`/payments/providers/${feeProvider}/fees`, { percentBps: pctBps, flatMinor: String(flatMinor), capMinor: capMinor === null ? null : String(capMinor) }), { success: t('settings.feesSaved') });

  // Settlement account.
  const [bank, setBank] = useState('');
  const [last4, setLast4] = useState('');
  const [time, setTime] = useState('06:00');
  const [days, setDays] = useState<'DAILY' | 'WEEKDAYS'>('DAILY');
  useEffect(() => {
    if (!settlement.data) return;
    setBank(settlement.data.bankName);
    setLast4(settlement.data.accountLast4);
    setTime(settlement.data.payoutTime);
    setDays(settlement.data.payoutDays);
  }, [settlement.data]);
  const bankValid = bank.trim().length > 0 && /^\d{4}$/.test(last4) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const saveBank = useCommerceAction(() => api.put('/payments/settlement', { bankName: bank.trim(), accountLast4: last4, payoutTime: time, payoutDays: days, timeZone: settlement.data?.timeZone ?? f.timeZone }), { success: t('settings.settlementSaved') });

  return (
    <RelayPage>
      <Crumbs items={[t('settings.crumb'), t('settings.title')]} />
      <RelayHeader title={t('settings.title')} subtitle={t('settings.hint')} />
      {profile.isPending ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <EmptyState title={t('settings.adminOnly')} />
      ) : (
        <div className="grid max-w-[720px] gap-5">
          <SideCard title={t('providers.title')}>
            {PROVIDERS.map((p) => {
              const r = providers.data?.find((x) => x.provider === p);
              return (
                <div key={p} className="flex flex-col gap-1 border-b border-divider pb-3 last:border-b-0 last:pb-0">
                  <div className="flex min-h-8 items-center gap-3 text-md">
                    <span className="flex-1 font-medium">{providerLabel(p)}</span>
                    <Pill tone={r?.configured ? 'jade' : 'neutral'}>{r?.configured ? t('settings.connected') : t('settings.notConfigured')}</Pill>
                  </div>
                  {p !== 'log' && <span className="text-[13px] text-slate">{t('settings.webhook')}: <code className="font-mono">{`${origin}/api/v1/payments/webhooks/${p}/${getTenant()}`}</code></span>}
                </div>
              );
            })}
          </SideCard>
          <SideCard title={t('settings.save')}>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('settings.provider')}>{(id) => <Select id={id} value={provider} onValueChange={setProvider} options={PROVIDERS.map((p) => ({ value: p, label: providerLabel(p) }))} />}</Field>
              <Field label={t('settings.secret')}>{(id) => <Input id={id} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
              <Field label={t('settings.publicKey')}>{(id) => <Input id={id} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />}</Field>
              <Button variant="primary" disabled={!secret || save.isPending} onClick={() => save.mutate(undefined)}>{t('settings.save')}</Button>
            </div>
          </SideCard>
          <SideCard title={t('settings.feesTitle')}>
            <span className="text-[13px] leading-normal text-slate">{t('settings.feesHint')}</span>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('settings.provider')}>{(id) => <Select id={id} value={feeProvider} onValueChange={setFeeProvider} options={PROVIDERS.map((p) => ({ value: p, label: providerLabel(p) }))} />}</Field>
              <Field label={t('settings.feePercent')}>{(id) => <Input id={id} inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />}</Field>
              <Field label={t('settings.feeFlat')}>{(id) => <Input id={id} inputMode="decimal" value={flat} onChange={(e) => setFlat(e.target.value)} />}</Field>
              <Field label={t('settings.feeCap')}>{(id) => <Input id={id} inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />}</Field>
              <Button variant="primary" disabled={!feesValid || saveFees.isPending} onClick={() => saveFees.mutate(undefined)}>{t('settings.saveFees')}</Button>
            </div>
          </SideCard>
          <SideCard title={t('settings.settlementTitle')}>
            <span className="text-[13px] leading-normal text-slate">{t('settings.settlementHint')}</span>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('settings.bankName')}>{(id) => <Input id={id} value={bank} maxLength={80} onChange={(e) => setBank(e.target.value)} />}</Field>
              <Field label={t('settings.last4')}>{(id) => <Input id={id} inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} />}</Field>
              <Field label={t('settings.payoutTime')}>{(id) => <Input id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
              <Field label={t('settings.payoutDays')}>{(id) => <Select id={id} value={days} onValueChange={(v) => setDays(v as 'DAILY' | 'WEEKDAYS')} options={[{ value: 'DAILY', label: t('settings.daily') }, { value: 'WEEKDAYS', label: t('settings.weekdays') }]} />}</Field>
              <Button variant="primary" disabled={!bankValid || saveBank.isPending} onClick={() => saveBank.mutate(undefined)}>{t('settings.saveSettlement')}</Button>
            </div>
          </SideCard>
        </div>
      )}
    </RelayPage>
  );
}
