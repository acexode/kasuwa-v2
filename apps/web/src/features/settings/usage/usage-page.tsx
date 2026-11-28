'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Field, Input, NumberInput, Select } from '@kasuwa/ui';
import { api, ApiError } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { SettingsBlock, SettingsPage } from '../chrome';

type Balance = { balance: number; currency: string; valueMinor: number; grants: Array<{ id: string; kind: string; amount: string; remaining: string; expires_at: string | null }> };
type Summary = { byKind: Array<{ kind: string; quantity: string; credits: string; events: string }>; byMember: Array<{ member_id: string; credits: string; events: string }> };
type Limit = { id: string; kind: 'rate' | 'quota' | 'stock'; metric: string; subjectType: string; windowUnit: string | null; maxValue: number };

const num = (v: string | number) => Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

export function UsagePage() {
  const t = useTranslations('usage');
  const fmt = useFormat();
  const qc = useQueryClient();
  const balance = useQuery({ queryKey: ['usage', 'balance'], queryFn: async () => (await api.get<ItemResponse<Balance>>('/usage/balance')).data });
  const summary = useQuery({ queryKey: ['usage', 'summary'], queryFn: async () => (await api.get<ItemResponse<Summary>>('/usage/summary')).data });
  const limits = useQuery({ queryKey: ['usage', 'limits'], queryFn: async () => (await api.get<ItemResponse<Limit[]>>('/usage/limits')).data });
  const forbidden = [balance.error, summary.error, limits.error].some((e) => e instanceof ApiError && e.isForbidden);

  const [kind, setKind] = useState<Limit['kind']>('quota');
  const [metric, setMetric] = useState('ai_tokens');
  const [windowUnit, setWindowUnit] = useState('month');
  const [max, setMax] = useState<number | null>(100000);
  const addLimit = useMutation({
    mutationFn: () => api.put('/usage/limits', { kind, metric, subjectType: 'tenant', windowUnit: kind === 'stock' ? null : windowUnit, maxValue: max ?? 0 }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['usage', 'limits'] }),
    onError: (e) => notify.error(e),
  });
  const removeLimit = useMutation({ mutationFn: (id: string) => api.delete(`/usage/limits/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['usage', 'limits'] }) });
  const [grant, setGrant] = useState('1000');
  const addGrant = useMutation({
    mutationFn: () => api.post('/usage/grants', { kind: 'topup', amount: Number(grant) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['usage', 'balance'] }),
    onError: (e) => notify.error(e),
  });

  const kinds = summary.data?.byKind ?? [];
  const limitFor = (kindName: string) => (limits.data ?? []).find((l) => l.metric === kindName && l.kind === 'quota');
  const lab = 'text-[13px] font-semibold';
  return (
    <SettingsPage title={t('title')} description={t('subtitle')}>
      {forbidden ? <Banner tone="warning">{t('noBilling')}</Banner> : null}

      <SettingsBlock title={t('balance')} description={t('balanceHelp')}>
        <div className="flex flex-col gap-1">
          <span className="text-[28px] font-semibold leading-tight tabular-nums" data-testid="balance">{num(balance.data?.balance ?? 0)}</span>
          {balance.data ? <span className="text-[13px] text-slate-strong">{t('value', { amount: fmt.money({ amountMinor: String(balance.data.valueMinor), currencyCode: balance.data.currency }) })}</span> : null}
        </div>
        <div className="flex items-end gap-2">
          <Field label={t('amount')}>{(id) => <Input id={id} inputMode="numeric" value={grant} onChange={(e) => setGrant(e.target.value)} />}</Field>
          <Button variant="secondary" loading={addGrant.isPending} onClick={() => addGrant.mutate()}>{t('addGrant')}</Button>
        </div>
      </SettingsBlock>

      <SettingsBlock title={t('byType')} description={t('byTypeHelp')}>
        {kinds.length === 0 ? <p className="m-0 text-sm text-slate">{t('empty')}</p> : null}
        {kinds.map((r) => {
          const lim = limitFor(r.kind);
          const pct = lim ? Math.min(100, (Number(r.credits) / lim.maxValue) * 100) : null;
          return (
            <div key={r.kind} className="flex flex-col gap-1.5 border-b border-divider pb-4 last:border-b-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold">{r.kind}</span>
                <span className="text-sm"><b className="tabular-nums">{num(r.credits)}</b>{lim ? <span className="text-slate"> {t('of', { max: num(lim.maxValue) })}</span> : null}</span>
              </div>
              {pct !== null && (
                <span role="meter" aria-label={r.kind} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="block h-1.5 rounded-sm bg-divider">
                  <span className={`block h-full rounded-sm ${pct >= 80 ? 'bg-champagne' : 'bg-slate-strong'}`} style={{ width: `${pct}%` }} />
                </span>
              )}
              <div className="flex justify-between text-[12.5px] text-slate">
                <span>{t('events', { n: num(r.events), qty: num(r.quantity) })}</span>
                {pct !== null && <span>{t('usedPct', { pct: Math.round(pct) })}</span>}
              </div>
            </div>
          );
        })}
      </SettingsBlock>

      <SettingsBlock title={t('byMember')} description={t('byMemberHelp')}>
        {(summary.data?.byMember ?? []).length === 0 ? <p className="m-0 text-sm text-slate">{t('empty')}</p> : null}
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs font-medium tracking-[0.06em] text-slate"><th className="pb-2 font-medium">{t('member').toUpperCase()}</th><th className="pb-2 text-right font-medium">{t('credits').toUpperCase()}</th></tr></thead>
          <tbody>{(summary.data?.byMember ?? []).map((r) => <tr key={r.member_id} className="border-t border-divider"><td className="truncate py-2">{r.member_id.startsWith('0000') ? '-' : r.member_id.slice(0, 8)}</td><td className="py-2 text-right tabular-nums">{num(r.credits)}</td></tr>)}</tbody>
        </table>
      </SettingsBlock>

      <SettingsBlock title={t('limits')} description={t('limitsHelp')} last>
        {(limits.data ?? []).length === 0 ? <p className="m-0 text-sm text-slate">{t('noLimits')}</p> : null}
        <ul className="m-0 flex list-none flex-col p-0">
          {(limits.data ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2 border-b border-divider py-2 text-sm">
              <span className="font-semibold">{l.metric}</span>
              <span className="text-slate">{l.kind} · {l.subjectType} · {l.windowUnit ?? '-'} · {num(l.maxValue)}</span>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => removeLimit.mutate(l.id)}>{t('remove')}</Button>
            </li>
          ))}
        </ul>
        <div className="grid items-end gap-2 md:grid-cols-5">
          <Field label={t('limitKind')}>{(id) => <Select id={id} value={kind} onValueChange={(v) => setKind(v as Limit['kind'])} options={[{ value: 'rate', label: 'rate' }, { value: 'quota', label: 'quota' }, { value: 'stock', label: 'stock' }]} />}</Field>
          <Field label={t('metric')}>{(id) => <Input id={id} value={metric} onChange={(e) => setMetric(e.target.value)} />}</Field>
          <Field label={t('window')}>{(id) => <Select id={id} value={windowUnit} onValueChange={setWindowUnit} options={['second', 'minute', 'hour', 'day', 'week', 'month'].map((v) => ({ value: v, label: v }))} />}</Field>
          <Field label={t('max')}>{(id) => <NumberInput id={id} value={max} onValueChange={setMax} />}</Field>
          <Button variant="primary" loading={addLimit.isPending} disabled={!metric} onClick={() => addLimit.mutate()}>{t('addLimit')}</Button>
        </div>
      </SettingsBlock>
    </SettingsPage>
  );
}
