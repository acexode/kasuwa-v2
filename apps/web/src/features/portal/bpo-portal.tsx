'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, ViewedIcon, Field, Input, Select, Skeleton, Tag, Textarea } from '@kasuwa/ui';
import { tabClass } from './portal-ui';
import { errMessage, usePortal } from './portal-context';

type Programme = { id: string; name: string };
type Resp<T> = { data: T; meta?: { available?: boolean; capabilities?: Record<string, boolean> } };
type Metric = { key: string; label: string; value: number | null; target: number | null; unit: string };
type Trend = { key: string; label: string; unit: string; points: { date: string; value: number | null }[] };
type Script = { id: string; name: string; version: string; summary: string | null };
type Report = { id: string; name: string; period: string; url: string | null; pdfUrl?: string | null };
type UsageLine = { label: string; quantity: number; unit: string; amountMinor: string | null; currencyCode: string | null };
type Usage = { period: string; lines: UsageLine[]; totalMinor: string | null; currencyCode: string | null };
type RecordingRow = { id: string; callAt: string; durationSeconds: number; agent: string | null };

function useSection<T>(programme: string, section: string, enabled = true, query = '') {
  const p = usePortal();
  return useQuery({ queryKey: ['portal', p.tenant, p.portal, 'bpo', programme, section, query], enabled, queryFn: () => p.get<Resp<T>>(`/portal/bpo/programmes/${programme}/${section}${query}`) });
}

function Section<T>({ q, children, empty }: { q: ReturnType<typeof useSection<T>>; children: (d: T) => React.ReactNode; empty?: (d: T) => boolean }) {
  const t = useTranslations('portal.bpo');
  if (q.isLoading) return <Skeleton className="h-32" />;
  if (q.error) return <Banner tone="danger">{errMessage(q.error, t('failed'))}</Banner>;
  if (q.data?.meta?.available === false) return <Banner tone="info">{t('notAvailable')}</Banner>;
  const d = q.data!.data;
  if (empty?.(d)) return <EmptyState title={t('nothing')} />;
  return <>{children(d)}</>;
}

const money = (minor: string, currency: string | null): string => (Number(minor) / 100).toLocaleString(undefined, { style: 'currency', currency: currency ?? 'NGN' });

/** A daily line chart. Days without a value leave a gap rather than dropping to zero. */
export function TrendChart({ trend, label }: { trend: Trend; label: string }) {
  const w = 240, h = 56, pad = 4;
  const vals = trend.points.map((p) => p.value);
  const nums = vals.filter((v): v is number => v !== null);
  if (!nums.length) return <p className="text-[13px] text-slate">{label}</p>;
  const lo = trend.unit === 'percent' ? Math.min(0, ...nums) : 0;
  const hi = Math.max(trend.unit === 'percent' ? 100 : 1, ...nums);
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, vals.length - 1);
  const y = (v: number) => h - pad - ((v - lo) / (hi - lo || 1)) * (h - pad * 2);
  // Break the line wherever a day has no value.
  const runs: string[] = [];
  let cur: string[] = [];
  vals.forEach((v, i) => { if (v === null) { if (cur.length) runs.push(cur.join(' ')); cur = []; } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`); });
  if (cur.length) runs.push(cur.join(' '));
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} className="h-14 w-full text-jade">
      {runs.map((r, i) => (r.includes(' ') ? <polyline key={i} points={r} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /> : <circle key={i} cx={r.split(',')[0]} cy={r.split(',')[1]} r="2.5" fill="currentColor" />))}
    </svg>
  );
}

function Dashboard({ programme }: { programme: string }) {
  const t = useTranslations('portal.bpo');
  const q = useSection<{ asOf: string; metrics: Metric[]; trends?: Trend[] }>(programme, 'dashboard');
  return (
    <Section q={q}>
      {(d) => (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
          {d.metrics.map((m) => {
            const ok = m.value !== null && m.target !== null ? m.value <= m.target : null;
            return (
              <div key={m.key} className="flex flex-col gap-2.5 rounded-xl p-3.5 ring-1 ring-ring md:p-5">
                <p className="text-[13.5px] text-slate-strong">{m.label}</p>
                <p className="text-[26px] font-semibold leading-none tracking-[-0.02em] md:text-[32px]">{m.value ?? t('noValue')}<span className="ms-1 text-base font-normal text-slate">{m.unit}</span></p>
                {m.target !== null && <p className={`text-[13px] ${ok === false ? 'text-danger' : 'text-slate'}`}>{t('target', { value: m.target, unit: m.unit })}</p>}
              </div>
            );
          })}
          {(d.trends ?? []).length > 0 && (
            <section className="col-span-2 mt-2 flex flex-col gap-3 md:col-span-4" aria-label={t('trends.title')}>
              <h3 className="m-0 text-[15px] font-semibold">{t('trends.title')}</h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-4">
                {d.trends!.map((tr) => {
                  const last = [...tr.points].reverse().find((p) => p.value !== null)?.value ?? null;
                  const name = t.has(`trends.${tr.key}`) ? t(`trends.${tr.key}`) : tr.label;
                  return (
                    <div key={tr.key} className="flex flex-col gap-2 rounded-xl p-3.5 ring-1 ring-ring md:p-5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-[13.5px] text-slate-strong">{name}</p>
                        <p className="text-[13px] font-semibold tabular-nums">{last === null ? t('noValue') : tr.unit === 'percent' ? `${last}%` : last}</p>
                      </div>
                      <TrendChart trend={tr} label={t('trends.chart', { name })} />
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </Section>
  );
}

/** Report links need the portal token, so the file is fetched with it and saved from a blob. */
function ReportRow({ report }: { report: Report }) {
  const t = useTranslations('portal.bpo');
  const p = usePortal();
  const download = useMutation({
    mutationFn: async ({ url, ext }: { url: string; ext: string }) => {
      const res = await fetch(url, { headers: { authorization: `Bearer ${p.token}` } });
      if (!res.ok) throw new Error(String(res.status));
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = `${report.name} ${report.period}.${ext}`;
      a.click();
      URL.revokeObjectURL(href);
    },
  });
  const link = (url: string | null | undefined, ext: 'csv' | 'pdf') => url && (
    <Button size="sm" variant="secondary" aria-label={t('downloadAs', { name: report.name, period: report.period, format: t(ext) })} loading={download.isPending && download.variables?.ext === ext} onClick={() => download.mutate({ url, ext })}>{t(ext)}</Button>
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex-1">{report.name}</span>
      <span className="text-fg-muted">{report.period}</span>
      {link(report.url, 'csv')}
      {link(report.pdfUrl, 'pdf')}
      {download.isError && <span role="alert" className="text-sm text-danger">{t('downloadFailed')}</span>}
    </div>
  );
}

function Reports({ programme }: { programme: string }) {
  const p = usePortal();
  const q = useSection<Report[]>(programme, 'reports', p.can('bpo.reports'));
  return <Section q={q} empty={(d) => !d.length}>{(d) => <ul className="flex flex-col gap-2">{d.map((r) => <li key={r.id}><Card><ReportRow report={r} /></Card></li>)}</ul>}</Section>;
}

function Scripts({ programme }: { programme: string }) {
  const t = useTranslations('portal.bpo');
  const p = usePortal();
  const qc = useQueryClient();
  const q = useSection<Script[]>(programme, 'scripts', p.can('bpo.scripts'));
  const [comment, setComment] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approved' | 'rejected' }) => p.send('POST', `/portal/bpo/programmes/${programme}/scripts/${encodeURIComponent(id)}/decision`, { decision, comment: comment[id] || undefined }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['portal', p.tenant, p.portal, 'bpo', programme, 'scripts'] }),
  });
  return (
    <div className="flex flex-col gap-3">
      {decide.isSuccess && <Banner tone="success">{t('decided')}</Banner>}
      <Section q={q} empty={(d) => !d.length}>
        {(d) => (
          <ul className="flex flex-col gap-3">
            {d.map((s) => (
              <li key={s.id}>
                <Card className="flex flex-col gap-2">
                  <div className="flex items-center gap-2"><span className="font-medium">{s.name}</span><Tag>{t('version', { v: s.version })}</Tag></div>
                  {s.summary && <p className="text-fg-muted">{s.summary}</p>}
                  <Field label={t('comment')}>{(id) => <Textarea id={id} rows={2} value={comment[s.id] ?? ''} onChange={(e) => setComment({ ...comment, [s.id]: e.target.value })} />}</Field>
                  <div className="flex gap-2">
                    <Button variant="primary" loading={decide.isPending} onClick={() => decide.mutate({ id: s.id, decision: 'approved' })}>{t('approve')}</Button>
                    <Button variant="danger" disabled={!comment[s.id]} loading={decide.isPending} onClick={() => decide.mutate({ id: s.id, decision: 'rejected' })}>{t('reject')}</Button>
                  </div>
                  {decide.error && <Banner tone="danger">{errMessage(decide.error, t('failed'))}</Banner>}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function UsageStatement({ programme }: { programme: string }) {
  const t = useTranslations('portal.bpo');
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const q = useSection<Usage | null>(programme, 'usage', /^\d{4}-\d{2}$/.test(period), `?period=${period}`);
  return (
    <div className="flex flex-col gap-3">
      <Field label={t('period')}>{(id) => <Input id={id} value={period} placeholder="YYYY-MM" onChange={(e) => setPeriod(e.target.value)} />}</Field>
      <Section q={q} empty={(d) => !d}>
        {(d) => (
          <Card className="flex flex-col gap-2">
            <table className="w-full text-base">
              <tbody>
                {d!.lines.map((l) => (
                  <tr key={l.label}>
                    <td>{l.label}</td>
                    <td className="text-right">{l.quantity.toLocaleString()} {l.unit}</td>
                    <td className="w-36 text-right">{l.amountMinor === null ? <Tag color="gray">{t('unpriced')}</Tag> : money(l.amountMinor, l.currencyCode)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d!.totalMinor !== null && <p className="font-semibold">{t('total')}: {money(d!.totalMinor, d!.currencyCode)}</p>}
            {d!.lines.some((l) => l.amountMinor === null) && <p className="text-sm text-fg-muted">{t('unpricedNote')}</p>}
          </Card>
        )}
      </Section>
    </div>
  );
}

/** The signed link lives five minutes; a player that fails to load asks for a fresh link instead of retrying the stale one. */
function RecordingItem({ programme, rec }: { programme: string; rec: RecordingRow }) {
  const t = useTranslations('portal.bpo');
  const p = usePortal();
  const [url, setUrl] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const fmtDate = (iso: string) => userDateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const play = useMutation({
    mutationFn: () => p.get<{ data: { url: string } }>(`/portal/bpo/programmes/${programme}/recordings/${rec.id}/url`),
    onSuccess: (r) => { setStale(false); setUrl(r.data.url); },
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <span className="flex-1">{fmtDate(rec.callAt)}</span>
        <span className="text-fg-muted">{rec.agent}</span>
        <span>{Math.round(rec.durationSeconds / 60)} {t('minutes')}</span>
        <Button size="sm" variant="secondary" aria-label={t('playAria', { date: fmtDate(rec.callAt) })} loading={play.isPending} onClick={() => play.mutate()}>{t('play')}</Button>
      </div>
      {url && <audio controls autoPlay src={url} onError={() => { setUrl(null); setStale(true); }} className="w-full" data-testid="recording-player" />}
      {stale && <Banner tone="warning">{t('linkExpired')}</Banner>}
      {play.error && <Banner tone="danger">{errMessage(play.error, t('failed'))}</Banner>}
    </div>
  );
}

function Recordings({ programme }: { programme: string }) {
  const p = usePortal();
  const q = useSection<RecordingRow[]>(programme, 'recordings', p.can('bpo.recordings'));
  return <Section q={q} empty={(d) => !d.length}>{(d) => <ul className="flex flex-col gap-2">{d.map((r) => <li key={r.id}><Card><RecordingItem programme={programme} rec={r} /></Card></li>)}</ul>}</Section>;
}

function SimpleList<T extends { id: string }>({ programme, section, enabled, render }: { programme: string; section: string; enabled: boolean; render: (row: T) => React.ReactNode }) {
  const q = useSection<T[]>(programme, section, enabled);
  return <Section q={q} empty={(d) => !d.length}>{(d) => <ul className="flex flex-col gap-2">{d.map((r) => <li key={r.id}><Card>{render(r)}</Card></li>)}</ul>}</Section>;
}

export function BpoPortal() {
  const t = useTranslations('portal.bpo');
  const p = usePortal();
  const progs = useQuery({ queryKey: ['portal', p.tenant, p.portal, 'bpo', 'programmes'], queryFn: () => p.get<{ data: Programme[] }>('/portal/bpo/programmes') });
  const [chosen, setChosen] = useState<string>('');
  const [active, setActive] = useState('');
  if (progs.isLoading) return <Skeleton className="h-40" />;
  const list = progs.data?.data ?? [];
  if (!list.length) return <EmptyState title={t('noProgrammes')} />;
  const programme = chosen || list[0]!.id;
  const tab = (value: string, perm: string, content: React.ReactNode) => ({ value, label: t(`tabs.${value}`), content, disabled: !p.can(perm) });
  const fmtDate = (iso: string) => userDateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const items = [
    tab('dashboard', 'bpo.dashboard', <Dashboard programme={programme} />),
    tab('tickets', 'bpo.tickets', <SimpleList<{ id: string; number: string | null; subject: string; status: string }> programme={programme} section="tickets" enabled={p.can('bpo.tickets')} render={(r) => <div className="flex gap-3"><span className="font-mono text-xs text-slate">{r.number}</span><span className="flex-1">{r.subject}</span><Tag>{r.status}</Tag></div>} />),
    tab('reports', 'bpo.reports', <Reports programme={programme} />),
    tab('usage', 'bpo.usage', <UsageStatement programme={programme} />),
    tab('scripts', 'bpo.scripts', <Scripts programme={programme} />),
    tab('recordings', 'bpo.recordings', <Recordings programme={programme} />),
    tab('qa', 'bpo.qa', <SimpleList<{ id: string; score: number; maxScore: number; evaluatedAt: string }> programme={programme} section="qa" enabled={p.can('bpo.qa')} render={(r) => <div className="flex gap-3"><span className="flex-1">{fmtDate(r.evaluatedAt)}</span><Tag color={r.score / r.maxScore >= 0.8 ? 'green' : 'orange'}>{r.score}/{r.maxScore}</Tag></div>} />),
  ];
  const current = items.find((i) => i.value === active && !i.disabled) ?? items.find((i) => !i.disabled);
  const name = list.find((x) => x.id === programme)?.name ?? '';
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[13px] text-slate-strong">{t('programme')}</span>
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.01em] md:text-[26px]">{name}</h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-sunken px-3 text-[13px] font-medium text-slate-strong"><ViewedIcon size={14} aria-hidden />{t('readOnly')}</span>
          {list.length > 1 && <Select value={programme} onValueChange={setChosen} options={list.map((x) => ({ value: x.id, label: x.name }))} />}
        </div>
      </div>
      <div role="tablist" className="flex gap-[22px] overflow-x-auto border-b border-ring">
        {items.map((i) => <button key={i.value} type="button" role="tab" aria-selected={current?.value === i.value} disabled={i.disabled} onClick={() => setActive(i.value)} className={`${tabClass(current?.value === i.value, 'h-11')} flex-none disabled:opacity-40`}>{i.label}</button>)}
      </div>
      <div role="tabpanel" key={`${programme}-${current?.value}`}>{current?.content}</div>
    </div>
  );
}
