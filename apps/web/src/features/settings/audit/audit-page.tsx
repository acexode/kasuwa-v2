'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AbTestsIcon, Banner, Button, CalendarIcon, ChevronDownIcon, ChevronRightIcon, Field, Input, RetryIcon, ShieldIcon, Switch, cn } from '@kasuwa/ui';
import { streamSse } from '@/features/ai/sse';
import { TableFrame } from '@/features/compliance/cp-ui';
import { BodyRow, FilterChip, HeadRow, Pill, SearchBox, relBtn, type PillTone } from '@/features/relay/relay-ui';
import { api } from '@/lib/api';
import type { ItemResponse } from '@/lib/contracts';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { SettingsPage } from '../chrome';
import { auditPhrase } from '../home/settings-home';
import { useSettingsFlags } from '../nav/use-flags';
import { useAuditExport } from './use-audit-export';

export type AuditRow = { id: string; seq: number; category: string; type: string; actor: { type: string; id: string; name?: string }; object: string | null; recordId: string | null; ip?: string | null; payload: Record<string, unknown>; createdAt: string };
type Verify = { ok: boolean; checked: number; startSeq: number | null; brokenAtSeq?: number; reason?: string };
type Page = { data: AuditRow[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } };
type Filters = { category: string; type: string; actorId: string; object: string; from: string; to: string };

const EMPTY: Filters = { category: '', type: '', actorId: '', object: '', from: '', to: '' };
const COLS = '72px minmax(0,2.2fr) minmax(0,1.1fr) 150px 24px';
const DAY = 86_400_000;

export function filterQuery(f: Filters, before?: string): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, k === 'from' || k === 'to' ? new Date(v).toISOString() : v);
  if (before) p.set('before', before);
  p.set('limit', '50');
  return p.toString();
}

/** Start of the window a date choice stands for, as an ISO string ('' for "any time"). */
export function windowStart(choice: string, now = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (choice === 'today') return new Date(day).toISOString();
  if (choice === '7d') return new Date(day - 6 * DAY).toISOString();
  if (choice === '30d') return new Date(day - 29 * DAY).toISOString();
  return '';
}

const humanise = (s: string): string => s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const shortId = (id: string | null): string => (id ? id.slice(0, 8) : '');
export const actorName = (r: Pick<AuditRow, 'actor'>): string => r.actor.name ?? `${r.actor.type}:${r.actor.id.slice(0, 8)}`;

/** The sentence: who did what to which thing. `verb` is lower case and ends where the target starts. */
export function describe(r: AuditRow): { verb: string; target: string } {
  const target = r.object ? `${humanise(r.object)}${r.recordId ? ` ${shortId(r.recordId)}` : ''}` : '';
  const fields = Array.isArray(r.payload.changedFields) ? (r.payload.changedFields as string[]) : [];
  switch (r.type) {
    case 'record.created': return { verb: 'created', target };
    case 'record.deleted': return { verb: 'deleted', target };
    case 'record.updated': return { verb: fields.length === 1 ? `changed ${humanise(fields[0]!)} of` : fields.length > 1 ? `changed ${fields.length} fields of` : 'changed', target };
    case 'export.created': return { verb: 'exported', target: target || String(r.payload.format ?? '') };
    case 'file.downloaded': return { verb: 'downloaded a file', target: '' };
    case 'sensitive_field.viewed': return { verb: `read encrypted field ${humanise(String(r.payload.field ?? ''))} on`.replace('  ', ' '), target };
    case 'auth.login': case 'auth.sign_in': case 'auth.signed_in': return { verb: 'signed in', target: '' };
    case 'auth.logout': case 'auth.sign_out': return { verb: 'signed out', target: '' };
    default: {
      // "changed payment settlement" already names the object, so it is not repeated after it.
      const verb = auditPhrase(r.type);
      return { verb, target: r.object && verb.includes(humanise(r.object)) && !r.recordId ? '' : target };
    }
  }
}

/** Before and after of one changed field, for the Detail column. */
export function changeDetail(r: AuditRow): string {
  const b = r.payload.before as Record<string, unknown> | undefined;
  const a = r.payload.after as Record<string, unknown> | undefined;
  const keys = Object.keys(a ?? {});
  if (r.type !== 'record.updated' || keys.length !== 1) return r.type.startsWith('auth.') && r.ip ? r.ip : '';
  const k = keys[0]!;
  const show = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return `${show(b?.[k])} → ${show(a?.[k])}`;
}

const kindOf = (r: AuditRow): { key: string; tone: PillTone } => {
  if (r.type.startsWith('sensitive_field')) return { key: 'sensitive', tone: 'champagne' };
  const map: Record<string, string> = { data: 'record', auth: 'signin', admin: 'settings', security: 'security', access: 'export' };
  return { key: map[r.category] ?? 'other', tone: 'neutral' };
};

/** Audit log: every change to records, settings, permissions and exports, with the proof the log itself is intact. */
export function AuditPage() {
  const t = useTranslations('audit');
  const ts = useTranslations('settingsCompliance');
  const fmt = useFormat();
  const flags = useSettingsFlags();
  const [applied, setApplied] = useState<Filters>({ ...EMPTY, from: windowStart('today') });
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [retention, setRetention] = useState('365');
  const [search, setSearch] = useState('');
  const [when, setWhen] = useState('today');
  const [open, setOpen] = useState<string | null>(null);
  const [raw, setRaw] = useState(false);
  const liveAbort = useRef<AbortController | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  const load = useCallback(async (f: Filters, before?: string) => {
    const r = await api.get<Page>(`/audit/events?${filterQuery(f, before)}`);
    setRows((cur) => (before ? [...cur, ...r.data] : r.data));
    setNext(r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null);
  }, []);
  useEffect(() => { void load(applied).catch((e) => notify.error(e)); }, [applied, load]);

  useQuery({
    queryKey: ['audit', 'settings'],
    queryFn: async () => {
      const d = (await api.get<ItemResponse<{ retentionDays: number }>>('/audit/settings')).data;
      setRetention(String(d.retentionDays));
      return d;
    },
  });

  const verify = useMutation({ mutationFn: async () => (await api.get<ItemResponse<Verify>>('/audit/verify')).data, onSuccess: () => setCheckedAt(new Date()) });
  useEffect(() => verify.mutate(), []);

  useEffect(() => {
    liveAbort.current?.abort();
    if (!live) return;
    const ac = new AbortController();
    liveAbort.current = ac;
    void streamSse('/audit/events/stream', { method: 'GET', signal: ac.signal, onEvent: (e) => setRows((cur) => [e as AuditRow, ...cur].slice(0, 500)) }).catch(() => undefined);
    return () => ac.abort();
  }, [live]);

  const exporter = useAuditExport();
  const exportCsv = () => exporter.mutate(filterQuery(applied), {
    onSuccess: ({ filename, csv }) => {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => notify.error(e),
  });
  const saveRetention = useMutation({
    mutationFn: () => api.put('/audit/settings', { retentionDays: Number(retention) }),
    onSuccess: () => notify.success(t('saveRetention')),
    onError: (e) => notify.error(e),
  });

  const v = verify.data;
  const sentence = (r: AuditRow): string => { const d = describe(r); return `${actorName(r)} ${d.verb} ${d.target}`.trim(); };
  const shown = useMemo(() => rows.filter((r) => !search || `${sentence(r)} ${r.type} ${changeDetail(r)}`.toLowerCase().includes(search.toLowerCase())), [rows, search]);
  const people = useMemo(() => { const m = new Map<string, string>(); for (const r of rows) m.set(r.actor.id, actorName(r)); return [...m].map(([value, label]) => ({ value, label })); }, [rows]);
  const kinds = ['data', 'auth', 'admin', 'security', 'access'].map((c) => ({ value: c, label: ts(`audit.kinds.${kindOf({ category: c, type: '' } as AuditRow).key}`) }));
  const pick = (patch: Partial<Filters>) => setApplied((f) => ({ ...f, ...patch }));
  const dates = ['today', '7d', '30d'].map((d) => ({ value: d, label: ts(`audit.when.${d}`) }));
  const initials = (n: string) => n.split(/[\s:@.]+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();

  const banner: { tone: 'good' | 'bad' | 'idle'; body: ReactNode } = !v
    ? { tone: 'idle', body: t('notVerified') }
    : v.ok
      ? { tone: 'good', body: <><b>{ts('audit.intact')}</b> {ts('audit.intactBody', { count: v.checked, time: checkedAt ? fmt.time(checkedAt) : '' })}</> }
      : { tone: 'bad', body: t('broken', { seq: v.brokenAtSeq ?? 0, reason: v.reason ?? '' }) };

  return (
    <SettingsPage
      wide
      title={t('title')}
      description={ts('audit.description')}
      actions={flags && !flags.has('EXPORT_CSV') ? undefined : <button type="button" className={relBtn} disabled={exporter.isPending} onClick={exportCsv}><AbTestsIcon size={16} aria-hidden />{t('export')}</button>}
    >
      <div role="status" className={cn('flex items-center gap-3 rounded-card px-5 py-3.5 text-[14px]', banner.tone === 'good' ? 'bg-jade-tint text-ink ring-1 ring-inset ring-jade' : banner.tone === 'bad' ? 'bg-status-critical-tint text-status-critical-text ring-1 ring-inset ring-status-critical-text/30' : 'bg-surface-sunken text-slate-strong ring-1 ring-inset ring-ring')}>
        <ShieldIcon size={18} aria-hidden className={banner.tone === 'good' ? 'text-jade-text' : ''} />
        <span className="min-w-0 flex-1">{banner.body}</span>
        <button type="button" disabled={verify.isPending} onClick={() => verify.mutate()} className={cn(relBtn, '!h-9')}><RetryIcon size={16} aria-hidden />{ts('audit.checkAgain')}</button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={ts('audit.search')} className="!w-[324px]" />
        <FilterChip label={ts('audit.kind')} value={applied.category} options={kinds} onChange={(c) => pick({ category: c })} anyLabel={ts('audit.anyKind')} />
        <FilterChip label={ts('audit.person')} value={applied.actorId} options={people} onChange={(a) => pick({ actorId: a })} anyLabel={ts('audit.anyPerson')} />
        <FilterChip label={ts('audit.date')} value={when} options={dates} onChange={(w) => { setWhen(w || 'any'); pick({ from: windowStart(w) }); }} anyLabel={ts('audit.when.any')} idle={ts('audit.when.any')} prefix={false} icon={<CalendarIcon size={14} aria-hidden />} />
        <span className="flex-1" />
        <label className="inline-flex items-center gap-2 text-[14px] text-slate-strong"><Switch checked={live} onCheckedChange={setLive} aria-label={t('live')} />{ts('audit.live')}</label>
      </div>

      <TableFrame footer={ts('audit.footer', { count: shown.length })}>
        <HeadRow cols={COLS}><span>{t('time')}</span><span>{ts('audit.cols.what')}</span><span>{ts('audit.cols.detail')}</span><span>{ts('audit.cols.kind')}</span><span /></HeadRow>
        {shown.length === 0 ? <div className="px-5 py-6 text-[14px] text-slate">{t('empty')}</div> : null}
        {shown.map((r) => {
          const d = describe(r);
          const who = actorName(r);
          const k = kindOf(r);
          const isOpen = open === r.id;
          const b = (r.payload.before ?? {}) as Record<string, unknown>;
          const a = (r.payload.after ?? {}) as Record<string, unknown>;
          const changed = Object.keys(a);
          const cell = (val: unknown) => (val === null || val === undefined ? '—' : typeof val === 'object' ? JSON.stringify(val) : String(val));
          return (
            <Fragment key={r.id}>
              <BodyRow cols={COLS} min={52} onClick={() => { setOpen(isOpen ? null : r.id); setRaw(false); }} className="cursor-pointer hover:bg-surface-sunken">
                <span className="font-mono text-[13px] text-slate-strong">{fmt.time(new Date(r.createdAt))}</span>
                <span className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-divider text-[10px] font-semibold text-slate-strong">{initials(who)}</span>
                  <button type="button" aria-expanded={isOpen} aria-label={sentence(r)} className="min-w-0 truncate border-0 bg-transparent p-0 text-left text-[14px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus">
                    <b className="font-semibold">{who}</b> {d.verb}{d.target ? <> <span className="font-medium text-jade-link">{d.target}</span></> : null}
                  </button>
                </span>
                <span className="truncate text-slate-strong">{changeDetail(r)}</span>
                <Pill tone={k.tone} className="!h-6 !rounded-tag !font-medium">{ts(`audit.kinds.${k.key}`)}</Pill>
                {isOpen ? <ChevronDownIcon size={14} aria-hidden className="text-slate" /> : <ChevronRightIcon size={14} aria-hidden className="text-slate" />}
              </BodyRow>
              {isOpen ? (
                <div className="flex flex-col gap-3 border-b border-divider bg-surface-sunken px-4 py-4 pl-[88px] text-[13px]">
                  {changed.length ? (
                    <div className="grid grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-1.5">
                      <span className="text-slate">{ts('audit.field')}</span><span className="font-semibold">{ts('audit.before')}</span><span className="font-semibold">{ts('audit.after')}</span>
                      {changed.map((f) => (
                        <Fragment key={f}>
                          <span className="text-slate-strong">{humanise(f)}</span>
                          <span className="text-status-critical-text line-through">{cell(b[f])}</span>
                          <span className="font-semibold text-jade-text">{cell(a[f])}</span>
                        </Fragment>
                      ))}
                    </div>
                  ) : null}
                  <dl className="m-0 grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-1.5">
                    <dt className="text-slate">{t('when')}</dt><dd className="m-0">{fmt.dateTime(new Date(r.createdAt))}</dd>
                    <dt className="text-slate">{t('sequence')}</dt><dd className="m-0 font-mono">{r.seq}</dd>
                    <dt className="text-slate">{ts('audit.code')}</dt><dd className="m-0 font-mono">{r.type}</dd>
                    {r.ip ? <><dt className="text-slate">{ts('audit.ip')}</dt><dd className="m-0 font-mono">{r.ip}</dd></> : null}
                  </dl>
                  <label className="inline-flex w-fit items-center gap-2"><Switch checked={raw} onCheckedChange={setRaw} aria-label={t('viewRaw')} />{t('viewRaw')}</label>
                  {raw ? <pre className="m-0 max-h-80 overflow-auto rounded-menu bg-surface p-3 font-mono text-xs">{JSON.stringify(r.payload, null, 2)}</pre> : null}
                  <p className="m-0 text-slate">{t('immutable')}</p>
                </div>
              ) : null}
            </Fragment>
          );
        })}
      </TableFrame>
      {next ? <div><Button variant="ghost" onClick={() => void load(applied, next)}>{t('more')}</Button></div> : null}

      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('retention')}>{(id) => <Input id={id} inputMode="numeric" value={retention} onChange={(e) => setRetention(e.target.value)} className="!w-40" />}</Field>
        <Button variant="secondary" loading={saveRetention.isPending} onClick={() => saveRetention.mutate()}>{t('saveRetention')}</Button>
      </div>
      {live ? <Banner tone="info">{t('liveOn')}</Banner> : null}
    </SettingsPage>
  );
}
