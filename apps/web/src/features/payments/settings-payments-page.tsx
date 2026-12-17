'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { CopyIcon, EmptyState, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { useCommerceAction, useCommerceGet } from '@/features/catalog/commerce';
import { useQuery } from '@tanstack/react-query';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { relPrimary, Surface } from '@/features/relay/relay-ui';
import { StatusDot } from '@/features/channels/ch-ui';
import { SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { LetterMark } from '@/features/settings/integrations/intg-ui';
import { Labelled, LabelledSelect, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import type { Overview, Settlement } from './types';
import { providerLabel } from './util';

type Provider = { provider: string; configured: boolean; isActive: boolean; publicKey: string | null; feePercentBps: number; feeFlatMinor: string; feeCapMinor: string | null };
type SettlementRow = Settlement & { timeZone: string };
const PROVIDERS = ['paystack', 'flutterwave', 'log'] as const;
type MatchingRules = { matchByLink: boolean; matchByReference: boolean; suggestMatches: boolean; sendReceipts: boolean };
const RULES = ['matchByLink', 'matchByReference', 'suggestMatches', 'sendReceipts'] as const;

/** Each matching rule is a switch that saves as soon as it is flipped, so turning one off takes effect on the very next payment. */
function MatchingRulesBlock() {
  const ti = useTranslations('intg.payments');
  const rules = useCommerceGet<MatchingRules>('/payments/matching-rules', true);
  const save = useCommerceAction((next: MatchingRules) => api.put('/payments/matching-rules', next), { success: ti('matching.saved') });
  const data = rules.data;
  return (
    <SettingsBlock title={ti('matching.title')} description={ti('matching.hint')}>
      {data ? RULES.map((r) => (
        <ToggleRow key={r} title={ti(`matching.rules.${r}.title`)} hint={ti(`matching.rules.${r}.hint`)} checked={data[r]} disabled={save.isPending} onChange={(v) => save.mutate({ ...data, [r]: v })} />
      )) : <Skeleton className="h-24 w-full" />}
      {data && !data.matchByLink ? <span className="text-[13px] leading-normal text-slate">{ti('matching.linkOffNote')}</span> : null}
    </SettingsBlock>
  );
}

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
  const capBelowFlat = capMinor !== null && flatMinor !== null && capMinor < flatMinor;
  const feesValid = pctBps !== null && flatMinor !== null && (cap.trim() === '' || capMinor !== null) && !capBelowFlat;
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

  const ti = useTranslations('intg.payments');
  const overview = useQuery({ queryKey: qk(getTenant(), 'commerce', 'payments', 'overview'), enabled: isAdmin, queryFn: async () => (await api.get<{ data: Overview }>('/payments/reconciliation')).data });
  const money = (minor: string, cur: string) => f.money({ amountMinor: minor, currencyCode: cur });
  const feeText = (r?: Provider) => {
    if (!r || (!r.feePercentBps && r.feeFlatMinor === '0')) return ti('feesNone');
    const cur = overview.data?.currency ?? 'NGN';
    return [r.feePercentBps ? `${r.feePercentBps / 100}%` : null, r.feeFlatMinor !== '0' ? money(r.feeFlatMinor, cur) : null].filter(Boolean).join(' + ') + (r.feeCapMinor ? `, ${ti('feesMax', { amount: money(r.feeCapMinor, cur) })}` : `, ${ti('feesNoCap')}`);
  };
  const copy = (text: string) => { void navigator.clipboard?.writeText(text); notify.success(ti('copied')); };
  const tile = (label: string, value: string) => <div className="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-surface-sunken p-3"><span className="text-[12px] text-slate">{label}</span><span className="truncate text-[14px] font-semibold tabular-nums">{value}</span></div>;
  const ov = overview.data;

  return (
    <SettingsPage wide title={t('settings.title')} description={ti('description')}
      aside={isAdmin ? (
        <>
          <Surface className="flex flex-col gap-3 p-5">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ti('webhooks')}</span>
            <span className="text-[13px] leading-normal text-slate">{ti('webhooksHint')}</span>
            {PROVIDERS.filter((p) => p !== 'log').map((p) => {
              const url = `${origin}/api/v1/payments/webhooks/${p}/${getTenant()}`;
              return (
                <div key={p} className="flex items-center gap-2 rounded-[10px] bg-surface-sunken px-3 py-2">
                  <span className="min-w-0 flex-1 break-all font-mono text-[11px] leading-snug">{url}</span>
                  <button type="button" aria-label={ti('copy', { name: providerLabel(p) })} title={ti('copy', { name: providerLabel(p) })} className="flex size-6 flex-none items-center justify-center border-0 bg-transparent text-slate-strong" onClick={() => copy(url)}><CopyIcon size={14} /></button>
                </div>
              );
            })}
          </Surface>
          {ov ? (
            <Surface className="flex flex-col gap-2 p-5">
              <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ti('today')}</span>
              {[[ti('received'), money(ov.summary.receivedToday.amountMinor, ov.currency)], [ti('matched'), money(ov.summary.matchedToday.amountMinor, ov.currency)], [ti('unmatched'), ti('transfers', { count: ov.summary.needsMatching.count })]].map(([k, v]) => (
                <div key={k} className="flex justify-between text-[14px]"><span className="text-slate">{k}</span><span className="font-medium tabular-nums">{v}</span></div>
              ))}
            </Surface>
          ) : null}
        </>
      ) : undefined}>
      {profile.isPending ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <Surface className="p-6"><EmptyState title={t('settings.adminOnly')} /></Surface>
      ) : (
        <>
          {PROVIDERS.map((p) => {
            const r = providers.data?.find((x) => x.provider === p);
            const test = p === 'log';
            return (
              <Surface key={p} className="flex flex-col gap-3 px-6 py-5">
                <div className="flex items-center gap-3">
                  <LetterMark name={test ? ti('testGateway') : providerLabel(p)} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-x-2.5 text-lg font-semibold">{test ? ti('testGateway') : providerLabel(p)}{test ? <span className="inline-flex h-6 items-center rounded-full bg-champagne-tint px-2 text-[12px] font-semibold text-champagne-text">{ti('testMode')}</span> : null}</span>
                    <span className="truncate text-[13px] text-slate">{test ? ti('testHint') : settlement.data ? ti('settlesTo', { bank: settlement.data.bankName, last4: settlement.data.accountLast4 }) : ti('noSettlement')}</span>
                  </div>
                  <StatusDot tone={r?.configured ? 'ok' : 'off'}>{r?.configured ? t('settings.connected') : t('settings.notConfigured')}</StatusDot>
                </div>
                {!test && (
                  <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
                    {tile(ti('feesLabel'), feeText(r))}
                    {tile(ti('keyLabel'), r?.publicKey ? `${r.publicKey.slice(0, 8)}••••` : r?.configured ? ti('keySet') : '—')}
                    {tile(ti('statusLabel'), r?.isActive ? ti('active') : ti('inactive'))}
                  </div>
                )}
              </Surface>
            );
          })}
          <SettingsCard>
            <SettingsBlock title={t('settings.save')} description={ti('keysHint')}>
              <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                <LabelledSelect label={t('settings.provider')} value={provider} onValueChange={setProvider} options={PROVIDERS.map((p) => ({ value: p, label: providerLabel(p) }))} />
                <Labelled label={t('settings.secret')}>{(id) => <YouInput id={id} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Labelled>
                <Labelled label={t('settings.publicKey')}>{(id) => <YouInput id={id} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />}</Labelled>
              </div>
              <div><button type="button" className={relPrimary} disabled={!secret || save.isPending} onClick={() => save.mutate(undefined)}>{t('settings.save')}</button></div>
            </SettingsBlock>
            <SettingsBlock title={t('settings.feesTitle')} description={t('settings.feesHint')}>
              <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                <LabelledSelect label={t('settings.provider')} value={feeProvider} onValueChange={setFeeProvider} options={PROVIDERS.map((p) => ({ value: p, label: providerLabel(p) }))} />
                <Labelled label={t('settings.feePercent')}>{(id) => <YouInput id={id} inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />}</Labelled>
                <Labelled label={t('settings.feeFlat')}>{(id) => <YouInput id={id} inputMode="decimal" value={flat} onChange={(e) => setFlat(e.target.value)} />}</Labelled>
                <Labelled label={t('settings.feeCap')} error={capBelowFlat ? t('settings.feeCapBelowFlat') : undefined}>{(id) => <YouInput id={id} inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />}</Labelled>
              </div>
              <div><button type="button" className={relPrimary} disabled={!feesValid || saveFees.isPending} onClick={() => saveFees.mutate(undefined)}>{t('settings.saveFees')}</button></div>
            </SettingsBlock>
            <SettingsBlock title={t('settings.settlementTitle')} description={t('settings.settlementHint')}>
              <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                <Labelled label={t('settings.bankName')}>{(id) => <YouInput id={id} value={bank} maxLength={80} onChange={(e) => setBank(e.target.value)} />}</Labelled>
                <Labelled label={t('settings.last4')}>{(id) => <YouInput id={id} inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} />}</Labelled>
                <Labelled label={t('settings.payoutTime')}>{(id) => <YouInput id={id} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Labelled>
                <LabelledSelect label={t('settings.payoutDays')} value={days} onValueChange={(v) => setDays(v as 'DAILY' | 'WEEKDAYS')} options={[{ value: 'DAILY', label: t('settings.daily') }, { value: 'WEEKDAYS', label: t('settings.weekdays') }]} />
              </div>
              <div><button type="button" className={relPrimary} disabled={!bankValid || saveBank.isPending} onClick={() => saveBank.mutate(undefined)}>{t('settings.saveSettlement')}</button></div>
            </SettingsBlock>
            <MatchingRulesBlock />
          </SettingsCard>
        </>
      )}
    </SettingsPage>
  );
}
