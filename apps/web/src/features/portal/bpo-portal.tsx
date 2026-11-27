'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Select, Skeleton, Tabs, Tag, Textarea } from '@kasuwa/ui';
import { errMessage, usePortal } from './portal-context';

type Programme = { id: string; name: string };
type Resp<T> = { data: T; meta?: { available?: boolean; capabilities?: Record<string, boolean> } };
type Metric = { key: string; label: string; value: number | null; target: number | null; unit: string };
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

function Dashboard({ programme }: { programme: string }) {
  const t = useTranslations('portal.bpo');
  const q = useSection<{ asOf: string; metrics: Metric[] }>(programme, 'dashboard');
  return (
    <Section q={q}>
      {(d) => (
        <div className="grid gap-3 sm:grid-cols-3">
          {d.metrics.map((m) => {
            const ok = m.value !== null && m.target !== null ? m.value <= m.target : null;
            return (
              <Card key={m.key}>
                <p className="text-sm text-fg-muted">{m.label}</p>
                <p className="text-2xl font-semibold">{m.value ?? t('noValue')}<span className="ml-1 text-base text-fg-muted">{m.unit}</span></p>
                {m.target !== null && <p className="text-sm"><Tag color={ok ? 'green' : 'red'}>{t('target', { value: m.target, unit: m.unit })}</Tag></p>}
              </Card>
            );
          })}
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
  const fmtDate = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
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
  if (progs.isLoading) return <Skeleton className="h-40" />;
  const list = progs.data?.data ?? [];
  if (!list.length) return <EmptyState title={t('noProgrammes')} />;
  const programme = chosen || list[0]!.id;
  const tab = (value: string, perm: string, content: React.ReactNode) => ({ value, label: t(`tabs.${value}`), content, disabled: !p.can(perm) });
  const fmtDate = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        {list.length > 1 && <Select value={programme} onValueChange={setChosen} options={list.map((x) => ({ value: x.id, label: x.name }))} />}
        {list.length === 1 && <Tag>{list[0]!.name}</Tag>}
      </div>
      <Tabs
        key={programme}
        items={[
          tab('dashboard', 'bpo.dashboard', <Dashboard programme={programme} />),
          tab('tickets', 'bpo.tickets', <SimpleList<{ id: string; number: string | null; subject: string; status: string }> programme={programme} section="tickets" enabled={p.can('bpo.tickets')} render={(r) => <div className="flex gap-3"><span className="text-fg-muted">{r.number}</span><span className="flex-1">{r.subject}</span><Tag>{r.status}</Tag></div>} />),
          tab('reports', 'bpo.reports', <Reports programme={programme} />),
          tab('usage', 'bpo.usage', <UsageStatement programme={programme} />),
          tab('scripts', 'bpo.scripts', <Scripts programme={programme} />),
          tab('recordings', 'bpo.recordings', <Recordings programme={programme} />),
          tab('qa', 'bpo.qa', <SimpleList<{ id: string; score: number; maxScore: number; evaluatedAt: string }> programme={programme} section="qa" enabled={p.can('bpo.qa')} render={(r) => <div className="flex gap-3"><span className="flex-1">{fmtDate(r.evaluatedAt)}</span><Tag color={r.score / r.maxScore >= 0.8 ? 'green' : 'orange'}>{r.score}/{r.maxScore}</Tag></div>} />),
        ]}
      />
    </div>
  );
}
