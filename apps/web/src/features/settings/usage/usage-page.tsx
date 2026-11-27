'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, NumberInput, Select } from '@kasuwa/ui';
import { api, ApiError } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';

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

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {forbidden ? <Banner tone="warning">{t('noBilling')}</Banner> : null}

      <Card className="flex flex-col gap-1">
        <span className="text-sm text-fg-muted">{t('balance')}</span>
        <span className="text-2xl font-semibold" data-testid="balance">{num(balance.data?.balance ?? 0)}</span>
        {balance.data ? <span className="text-base text-fg-muted">{t('value', { amount: fmt.money({ amountMinor: String(balance.data.valueMinor), currencyCode: balance.data.currency }) })}</span> : null}
        <div className="mt-2 flex items-end gap-2">
          <Field label={t('amount')}>{(id) => <Input id={id} inputMode="numeric" value={grant} onChange={(e) => setGrant(e.target.value)} />}</Field>
          <Button variant="secondary" loading={addGrant.isPending} onClick={() => addGrant.mutate()}>{t('addGrant')}</Button>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <h2 className="text-md font-semibold">{t('byType')}</h2>
          {(summary.data?.byKind ?? []).length === 0 ? <p className="text-base text-fg-muted">{t('empty')}</p> : null}
          <table className="w-full text-base">
            <thead><tr className="text-left text-sm text-fg-muted"><th>{t('kind')}</th><th className="text-right">{t('quantity')}</th><th className="text-right">{t('credits')}</th></tr></thead>
            <tbody>{(summary.data?.byKind ?? []).map((r) => <tr key={r.kind}><td>{r.kind}</td><td className="text-right">{num(r.quantity)}</td><td className="text-right">{num(r.credits)}</td></tr>)}</tbody>
          </table>
        </Card>
        <Card className="flex flex-col gap-2">
          <h2 className="text-md font-semibold">{t('byMember')}</h2>
          <table className="w-full text-base">
            <thead><tr className="text-left text-sm text-fg-muted"><th>{t('member')}</th><th className="text-right">{t('credits')}</th></tr></thead>
            <tbody>{(summary.data?.byMember ?? []).map((r) => <tr key={r.member_id}><td className="truncate">{r.member_id.startsWith('0000') ? '-' : r.member_id.slice(0, 8)}</td><td className="text-right">{num(r.credits)}</td></tr>)}</tbody>
          </table>
        </Card>
      </div>

      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('limits')}</h2>
        {(limits.data ?? []).length === 0 ? <p className="text-base text-fg-muted">{t('noLimits')}</p> : null}
        <ul className="flex flex-col gap-1">
          {(limits.data ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2 text-base">
              <span className="font-medium">{l.metric}</span>
              <span className="text-fg-muted">{l.kind} · {l.subjectType} · {l.windowUnit ?? '-'} · {num(l.maxValue)}</span>
              <Button size="sm" variant="ghost" onClick={() => removeLimit.mutate(l.id)}>{t('remove')}</Button>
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
      </Card>
    </div>
  );
}
