'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Banner, Button, Card, Field, Input, Select, Switch } from '@kasuwa/ui';
import { streamSse } from '@/features/ai/sse';
import { API_BASE, api, getAccessToken, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';

export type AuditRow = { id: string; seq: number; category: string; type: string; actor: { type: string; id: string; name?: string }; object: string | null; recordId: string | null; payload: Record<string, unknown>; createdAt: string };
type Verify = { ok: boolean; checked: number; startSeq: number | null; brokenAtSeq?: number; reason?: string };
type Page = { data: AuditRow[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } };
type Filters = { category: string; type: string; actorId: string; object: string; from: string; to: string };

const EMPTY: Filters = { category: '', type: '', actorId: '', object: '', from: '', to: '' };

export function filterQuery(f: Filters, before?: string): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, k === 'from' || k === 'to' ? new Date(v).toISOString() : v);
  if (before) p.set('before', before);
  p.set('limit', '50');
  return p.toString();
}

export function AuditPage() {
  const t = useTranslations('audit');
  const fmt = useFormat();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [retention, setRetention] = useState('365');
  const liveAbort = useRef<AbortController | null>(null);

  const load = useCallback(async (f: Filters, before?: string) => {
    const r = await api.get<Page>(`/audit/events?${filterQuery(f, before)}`);
    setRows((cur) => (before ? [...cur, ...r.data] : r.data));
    setNext(r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null);
  }, []);

  useEffect(() => {
    void load(applied).catch((e) => notify.error(e));
  }, [applied, load]);

  useQuery({
    queryKey: ['audit', 'settings'],
    queryFn: async () => {
      const d = (await api.get<ItemResponse<{ retentionDays: number }>>('/audit/settings')).data;
      setRetention(String(d.retentionDays));
      return d;
    },
  });

  const verify = useMutation({ mutationFn: async () => (await api.get<ItemResponse<Verify>>('/audit/verify')).data });
  useEffect(() => verify.mutate(), []);

  useEffect(() => {
    liveAbort.current?.abort();
    if (!live) return;
    const ac = new AbortController();
    liveAbort.current = ac;
    void streamSse('/audit/events/stream', { method: 'GET', signal: ac.signal, onEvent: (e) => setRows((cur) => [e as AuditRow, ...cur].slice(0, 500)) }).catch(() => undefined);
    return () => ac.abort();
  }, [live]);

  const exportCsv = async () => {
    const res = await fetch(`${API_BASE}/audit/events/export.csv?${filterQuery(applied)}`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
    if (!res.ok) return notify.error(new Error(res.statusText));
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = 'audit-log.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveRetention = useMutation({
    mutationFn: () => api.put('/audit/settings', { retentionDays: Number(retention) }),
    onSuccess: () => notify.success(t('saveRetention')),
    onError: (e) => notify.error(e),
  });

  const v = verify.data;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>

      <Banner tone={v ? (v.ok ? 'success' : 'danger') : 'info'} title={t('chain')} action={<Button size="sm" variant="secondary" loading={verify.isPending} onClick={() => verify.mutate()}>{t('verify')}</Button>}>
        {v ? (v.ok ? t('verified', { count: v.checked }) : t('broken', { seq: v.brokenAtSeq ?? 0, reason: v.reason ?? '' })) : t('notVerified')}
      </Banner>

      <Card className="grid items-end gap-2 md:grid-cols-6">
        <Field label={t('category')}>{(id) => <Select id={id} value={draft.category || 'all'} onValueChange={(c) => setDraft({ ...draft, category: c === 'all' ? '' : c })} options={['all', 'data', 'auth', 'admin', 'security', 'access'].map((c) => ({ value: c, label: c === 'all' ? t('all') : c }))} />}</Field>
        <Field label={t('type')}>{(id) => <Input id={id} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })} />}</Field>
        <Field label={t('actor')}>{(id) => <Input id={id} value={draft.actorId} onChange={(e) => setDraft({ ...draft, actorId: e.target.value })} />}</Field>
        <Field label={t('object')}>{(id) => <Input id={id} value={draft.object} onChange={(e) => setDraft({ ...draft, object: e.target.value })} />}</Field>
        <Field label={t('from')}>{(id) => <Input id={id} type="datetime-local" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />}</Field>
        <Field label={t('to')}>{(id) => <Input id={id} type="datetime-local" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />}</Field>
        <div className="flex gap-2 md:col-span-6">
          <Button variant="primary" onClick={() => setApplied(draft)}>{t('apply')}</Button>
          <Button variant="secondary" onClick={() => void exportCsv()}>{t('export')}</Button>
          <Switch checked={live} onCheckedChange={setLive} label={t('live')} />
        </div>
      </Card>

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-base">
          <thead><tr className="text-left text-sm text-fg-muted"><th className="p-2">{t('time')}</th><th>{t('event')}</th><th>{t('actor')}</th><th>{t('record')}</th></tr></thead>
          <tbody>
            {rows.length === 0 ? <tr><td className="p-4 text-fg-muted" colSpan={4}>{t('empty')}</td></tr> : null}
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-border align-top">
                <td className="whitespace-nowrap p-2">{fmt.dateTime(new Date(r.createdAt))}</td>
                <td><Badge>{r.category}</Badge> <span className="font-mono text-sm">{r.type}</span></td>
                <td className="text-sm">{r.actor.name ?? `${r.actor.type}:${r.actor.id.slice(0, 8)}`}</td>
                <td className="text-sm">{r.object ? `${r.object}${r.recordId ? ` ${r.recordId.slice(0, 8)}` : ''}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {next ? <div className="p-2"><Button variant="ghost" onClick={() => void load(applied, next)}>{t('more')}</Button></div> : null}
      </Card>

      <Card className="flex items-end gap-2">
        <Field label={t('retention')}>{(id) => <Input id={id} inputMode="numeric" value={retention} onChange={(e) => setRetention(e.target.value)} />}</Field>
        <Button variant="secondary" loading={saveRetention.isPending} onClick={() => saveRetention.mutate()}>{t('saveRetention')}</Button>
      </Card>
    </div>
  );
}
