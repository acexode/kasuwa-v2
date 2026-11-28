'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Banner, Button, CloseIcon, Field, Input, Select, Switch } from '@kasuwa/ui';
import { streamSse } from '@/features/ai/sse';
import { API_BASE, api, getAccessToken, getTenant } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { SettingsPage } from '../chrome';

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
  const [picked, setPicked] = useState<string | null>(null);
  const [raw, setRaw] = useState(false);
  const row = rows.find((r) => r.id === picked) ?? null;
  const who = (r: AuditRow) => r.actor.name ?? `${r.actor.type}:${r.actor.id.slice(0, 8)}`;
  const initials = (n: string) => n.split(/[\s:@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const target = (r: AuditRow) => (r.object ? `${r.object}${r.recordId ? ` · ${r.recordId.slice(0, 8)}` : ''}` : '');
  const th = 'text-xs font-medium tracking-[0.06em] text-slate';
  const cols = 'grid-cols-[88px_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1.4fr)] max-md:grid-cols-[72px_minmax(0,1fr)]';
  return (
    <SettingsPage
      wide
      title={t('title')}
      description={t('subtitle')}
      actions={<Button variant="secondary" className="!h-10 !rounded-control" onClick={() => void exportCsv()}>{t('export')}</Button>}
    >
      <div className="flex gap-6 max-lg:flex-col">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Banner tone={v ? (v.ok ? 'success' : 'danger') : 'info'} title={t('chain')} action={<Button size="sm" variant="secondary" loading={verify.isPending} onClick={() => verify.mutate()}>{t('verify')}</Button>}>
            {v ? (v.ok ? t('verified', { count: v.checked }) : t('broken', { seq: v.brokenAtSeq ?? 0, reason: v.reason ?? '' })) : t('notVerified')}
          </Banner>

          <div className="grid items-end gap-2 md:grid-cols-6">
            <Field label={t('category')}>{(id) => <Select id={id} value={draft.category || 'all'} onValueChange={(c) => setDraft({ ...draft, category: c === 'all' ? '' : c })} options={['all', 'data', 'auth', 'admin', 'security', 'access'].map((c) => ({ value: c, label: c === 'all' ? t('all') : c }))} />}</Field>
            <Field label={t('type')}>{(id) => <Input id={id} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })} />}</Field>
            <Field label={t('actor')}>{(id) => <Input id={id} value={draft.actorId} onChange={(e) => setDraft({ ...draft, actorId: e.target.value })} />}</Field>
            <Field label={t('object')}>{(id) => <Input id={id} value={draft.object} onChange={(e) => setDraft({ ...draft, object: e.target.value })} />}</Field>
            <Field label={t('from')}>{(id) => <Input id={id} type="datetime-local" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />}</Field>
            <Field label={t('to')}>{(id) => <Input id={id} type="datetime-local" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />}</Field>
            <div className="flex items-center gap-3 md:col-span-6">
              <Button variant="primary" onClick={() => setApplied(draft)}>{t('apply')}</Button>
              <Switch checked={live} onCheckedChange={setLive} label={t('live')} />
            </div>
          </div>

          <div role="grid" aria-label={t('title')} className="overflow-hidden border-t border-ring">
            <div role="row" className={`grid ${cols} gap-3 border-b border-ring bg-field px-4 py-2.5`}>
              <span className={th}>{t('time').toUpperCase()}</span><span className={`${th} max-md:hidden`}>{t('actor').toUpperCase()}</span><span className={th}>{t('event').toUpperCase()}</span><span className={`${th} max-md:hidden`}>{t('record').toUpperCase()}</span>
            </div>
            {rows.length === 0 ? <div className="p-4 text-sm text-slate">{t('empty')}</div> : null}
            {rows.map((r) => (
              <button
                key={r.id}
                type="button"
                role="row"
                aria-selected={picked === r.id}
                onClick={() => { setPicked(r.id); setRaw(false); }}
                className={`grid w-full ${cols} items-center gap-3 border-b border-divider px-4 py-2.5 text-left text-[13.5px] hover:bg-seg-track ${picked === r.id ? 'bg-jade-tint shadow-[inset_2px_0_0_var(--k-jade)]' : ''}`}
              >
                <span className="font-mono text-xs text-slate-strong">{fmt.time(new Date(r.createdAt))}</span>
                <span className="flex min-w-0 items-center gap-2 max-md:hidden">
                  <span aria-hidden className="inline-flex size-[18px] flex-none items-center justify-center rounded-full bg-seg-track text-[8px] font-bold text-slate-strong">{initials(who(r))}</span>
                  <span className="truncate">{who(r)}</span>
                </span>
                <span className="flex min-w-0 items-center gap-2"><Badge>{r.category}</Badge><span className="truncate font-mono text-xs">{r.type}</span></span>
                <span className="truncate text-slate-strong max-md:hidden">{target(r)}</span>
              </button>
            ))}
          </div>
          {next ? <div><Button variant="ghost" onClick={() => void load(applied, next)}>{t('more')}</Button></div> : null}

          <div className="flex items-end gap-2 border-t border-divider pt-4">
            <Field label={t('retention')}>{(id) => <Input id={id} inputMode="numeric" value={retention} onChange={(e) => setRetention(e.target.value)} />}</Field>
            <Button variant="secondary" loading={saveRetention.isPending} onClick={() => saveRetention.mutate()}>{t('saveRetention')}</Button>
          </div>
        </div>

        {row && (
          <aside aria-label={t('detail')} className="flex w-[380px] shrink-0 flex-col gap-3 border-l border-divider pl-6 max-lg:w-full max-lg:border-l-0 max-lg:pl-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('detail').toUpperCase()}</span>
                <h3 className="m-0 truncate font-mono text-[15px] font-semibold">{row.type}</h3>
              </div>
              <Button variant="ghost" size="sm" aria-label={t('closeDetail')} onClick={() => setPicked(null)} className="!size-7 !px-0"><CloseIcon size={14} /></Button>
            </div>
            <dl className="m-0 flex flex-col text-sm">
              {([
                [t('when'), fmt.dateTime(new Date(row.createdAt))],
                [t('who'), who(row)],
                [t('record'), target(row) || '—'],
                [t('category'), row.category],
                [t('sequence'), String(row.seq)],
              ] as const).map(([k, val]) => (
                <div key={k} className="grid grid-cols-[90px_minmax(0,1fr)] gap-3 border-b border-divider py-2"><dt className="text-slate">{k}</dt><dd className="m-0 break-words">{val}</dd></div>
              ))}
            </dl>
            <Switch checked={raw} onCheckedChange={setRaw} label={t('viewRaw')} />
            {raw && <pre className="m-0 max-h-80 overflow-auto rounded-menu bg-field p-3 font-mono text-xs">{JSON.stringify(row.payload, null, 2)}</pre>}
            <p className="m-0 text-[13px] leading-normal text-slate">{t('immutable')}</p>
          </aside>
        )}
      </div>
    </SettingsPage>
  );
}
