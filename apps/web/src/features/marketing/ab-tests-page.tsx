'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, DateTimePicker, DropdownMenu, Field, Input, MoreIcon, PlusIcon, Select, Sheet, Skeleton, SparklesIcon, Textarea, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { BodyRow, HeadRow, Pill, RelayHeader, RelayPage, StatCards, Surface, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { useMk, useMkAction, useRecords } from './hooks';
import { MarketingNav } from './marketing-nav';
import { Bar, ChannelLabel, pctText } from './mkt-c-ui';

export type AbRow = {
  id: string; legacy: boolean; name: string; channel: 'whatsapp' | 'sms' | 'email'; variable: string; metric: string; status: string; phase: 'draft' | 'running' | 'pick' | 'done';
  segmentName: string | null; testPercent: number; variants: { label: string; name: string; rate: number; sent: number }[]; confidencePct: number | null; significant: boolean;
  leaderLabel: string | null; upliftPts: number; winnerLabel: string | null; leaderName: string | null;
};
type Overview = {
  tests: AbRow[];
  totals: { running: number; pickable: number; avgUpliftPts: number | null; extraReplies: number; thisQuarter: number; thisQuarterClear: number };
  learnings: { kind: 'winner' | 'none'; test: string; channel: string; variable: string; winner: string | null; label: string | null }[];
};

/** Splits 100% as evenly as possible (the first versions get the remainder). */
export function evenSplit(n: number): number[] {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

const COLS = 'minmax(0,1.6fr) 112px minmax(0,1fr) 120px 240px 144px 40px';
const PHASE_TONE: Record<AbRow['phase'], PillTone> = { draft: 'neutral', running: 'neutral', pick: 'champagne', done: 'jade' };

type Version = { name: string; body: string; subject: string; templateName: string };
const blank = (): Version => ({ name: '', body: '', subject: '', templateName: '' });

function NewTest({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('mktC');
  const n = useTranslations('mktC.ab.new');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const segments = useRecords<{ name: string; objectType?: string }>('segment');
  const campaigns = useMk<{ id: string; name: string; status: string }[]>(open ? '/campaigns' : null);
  const [v, setV] = useState({ name: '', channel: 'whatsapp', segmentId: '', campaignId: '', variable: 'body', testPercent: '20', metric: 'reply', hours: '4', bar: '95', auto: null as string | null });
  const [versions, setVersions] = useState<Version[]>([blank(), blank()]);
  const email = v.channel === 'email';
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const setVer = (i: number, p: Partial<Version>) => setVersions(versions.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const metrics = email ? ['open', 'click'] : v.channel === 'sms' ? ['reply', 'bought'] : ['reply', 'read', 'bought'];
  const complete = email
    ? !!v.campaignId && versions.every((x) => x.subject.trim() && x.body.trim())
    : !!v.name.trim() && !!v.segmentId && versions.every((x) => x.name.trim() && x.body.trim());
  const save = useMkAction(async () => {
    if (email) {
      const split = evenSplit(versions.length);
      await api.put(`/marketing/campaigns/${v.campaignId}/ab-test`, {
        variants: versions.map((x, i) => ({ label: String.fromCharCode(65 + i), subject: x.subject.trim(), bodyHtml: x.body.trim(), percent: split[i] })),
        testPercent: Number(v.testPercent), winnerMetric: v.metric, winnerAfterHours: Number(v.hours),
      });
      return v.campaignId;
    }
    return (await api.post<{ data: { id: string } }>('/marketing/ab-tests', {
      name: v.name.trim(), channel: v.channel, variable: v.variable, segmentId: v.segmentId, testPercent: Number(v.testPercent), metric: v.metric, measureHours: Number(v.hours), confidenceThreshold: Number(v.bar),
      autoSendAt: v.auto, variants: versions.map((x) => ({ name: x.name.trim(), body: x.body.trim(), templateName: x.templateName.trim() || null })),
    })).data.id;
  }, { success: n('saved'), onDone: (id) => { onOpenChange(false); router.push(`/${tenant}/marketing/ab-tests/${id}`); } });

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={n('title')} subtitle={n('subtitle')}
      footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={() => onOpenChange(false)}>{n('cancel')}</Button><Button variant="primary" disabled={!complete || save.isPending} onClick={() => save.mutate(undefined)}>{n('save')}</Button></div>}>
      <div className="flex flex-col gap-4 p-6">
        <Field label={n('channel')}>{(id) => <Select id={id} value={v.channel} onValueChange={(channel) => { setV({ ...v, channel, metric: channel === 'email' ? 'open' : 'reply', variable: channel === 'email' ? 'subject' : 'body' }); }} options={['whatsapp', 'sms', 'email'].map((c) => ({ value: c, label: t(`channel.${c}`) }))} />}</Field>
        {email ? (
          <Field label={n('campaign')} hint={n('campaignHint')}>{(id) => <Select id={id} value={v.campaignId || undefined} placeholder={n('campaignPlaceholder')} onValueChange={(campaignId) => set({ campaignId })} options={(campaigns.data ?? []).filter((c) => c.status === 'draft').map((c) => ({ value: c.id, label: c.name }))} />}</Field>
        ) : (
          <>
            <Field label={n('name')}>{(id) => <Input id={id} autoFocus value={v.name} placeholder={n('namePlaceholder')} onChange={(e) => set({ name: e.target.value })} />}</Field>
            <Field label={n('segment')}>{(id) => <Select id={id} value={v.segmentId || undefined} placeholder={n('segmentPlaceholder')} onValueChange={(segmentId) => set({ segmentId })} options={(segments.data ?? []).filter((s) => (s.objectType ?? 'person') === 'person').map((s) => ({ value: s.id, label: s.name }))} />}</Field>
            <Field label={n('variable')}>{(id) => <Select id={id} value={v.variable} onValueChange={(variable) => set({ variable })} options={['body', 'language', 'send_time', 'offer', 'other'].map((x) => ({ value: x, label: t(`variable.${x}`) }))} />}</Field>
          </>
        )}
        {versions.map((x, i) => (
          <fieldset key={i} className="m-0 flex flex-col gap-3 rounded-card border-0 p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <legend className="px-1 text-[13px] font-semibold">{n('version', { label: String.fromCharCode(65 + i) })}</legend>
            {email ? (
              <>
                <Field label={n('subject')}>{(id) => <Input id={id} value={x.subject} onChange={(e) => setVer(i, { subject: e.target.value })} />}</Field>
                <Field label={n('body')}>{(id) => <Textarea id={id} rows={4} value={x.body} onChange={(e) => setVer(i, { body: e.target.value })} />}</Field>
              </>
            ) : (
              <>
                <Field label={n('versionName')}>{(id) => <Input id={id} value={x.name} placeholder={i === 0 ? n('versionNamePlaceholder') : ''} onChange={(e) => setVer(i, { name: e.target.value })} />}</Field>
                <Field label={n('message')}>{(id) => <Textarea id={id} rows={4} maxLength={1600} value={x.body} onChange={(e) => setVer(i, { body: e.target.value })} />}</Field>
                {v.channel === 'whatsapp' && <Field label={n('template')} hint={n('templateHint')}>{(id) => <Input id={id} value={x.templateName} onChange={(e) => setVer(i, { templateName: e.target.value })} />}</Field>}
              </>
            )}
          </fieldset>
        ))}
        <div className="flex gap-2">
          {versions.length < 4 && <Button size="sm" onClick={() => setVersions([...versions, blank()])}>{n('addVersion')}</Button>}
          {versions.length > 2 && <Button size="sm" variant="ghost" onClick={() => setVersions(versions.slice(0, -1))}>{n('removeVersion')}</Button>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={n('testPercent')} hint={n('testPercentHint')}>{(id) => <Input id={id} type="number" min={1} max={100} value={v.testPercent} onChange={(e) => set({ testPercent: e.target.value })} />}</Field>
          <Field label={n('hours')}>{(id) => <Input id={id} type="number" min={1} max={168} value={v.hours} onChange={(e) => set({ hours: e.target.value })} />}</Field>
        </div>
        <Field label={n('metric')}>{(id) => <Select id={id} value={v.metric} onValueChange={(metric) => set({ metric })} options={metrics.map((m) => ({ value: m, label: n(`metrics.${m}`) }))} />}</Field>
        {!email && (
          <>
            <Field label={n('bar')} hint={n('barHint')}>{(id) => <Select id={id} value={v.bar} onValueChange={(bar) => set({ bar })} options={['90', '95', '99'].map((b) => ({ value: b, label: `${b}%` }))} />}</Field>
            <Field label={n('auto')} hint={n('autoHint')}>{(id) => <DateTimePicker id={id} value={v.auto} onValueChange={(auto) => set({ auto })} locale={f.locale} />}</Field>
          </>
        )}
        <p className="m-0 text-[13px] text-slate">{n('consent')}</p>
      </div>
    </Sheet>
  );
}

export function AbTestsPage() {
  const t = useTranslations('mktC');
  const a = useTranslations('mktC.ab');
  const f = useFormat();
  const tenant = getTenant();
  const router = useRouter();
  const q = useMk<Overview>('/marketing/ab-tests/overview');
  const [creating, setCreating] = useState(false);
  const del = useMkAction((id: string) => api.delete(`/marketing/ab-tests/${id}`), { success: a('deleted') });
  const d = q.data;
  const tests = d?.tests ?? [];
  const tot = d?.totals;
  const metricName = (m: string) => t(`metricRateLower.${m}`);
  const confidence = (r: AbRow) => {
    if (r.confidencePct === null) return { text: '—', tone: 'text-slate', note: a('note.draft') };
    const text = a('sure', { pct: r.confidencePct });
    if (r.phase === 'done' && r.winnerLabel) return { text, tone: r.significant ? 'text-jade-text' : 'text-champagne-text', note: a('note.sent', { label: r.winnerLabel }) };
    if (r.significant) return { text, tone: 'text-jade-text', note: a('note.wins', { label: r.leaderLabel ?? '', pts: Math.round(r.upliftPts * 10) / 10 }) };
    return { text, tone: 'text-champagne-text', note: r.phase === 'done' ? a('note.none') : a('note.notClear') };
  };
  const sentence = (l: Overview['learnings'][number]) => (l.kind === 'winner' && l.winner ? a('learntWinner', { name: l.winner, test: l.test, variable: t(`variable.${l.variable}`).toLowerCase(), channel: t(`channel.${l.channel}`) }) : a('learntNone', { test: l.test }));

  return (
    <RelayPage>
      <MarketingNav current="abTests" />
      <RelayHeader
        title={a('title')}
        count={d ? f.number(tests.length) : undefined}
        subtitle={a('subtitle')}
        actions={<button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} aria-hidden />{a('newTest')}</button>}
      />
      <StatCards items={[
        { key: 'running', label: a('stats.running'), value: f.number(tot?.running ?? 0), sub: tot?.pickable ? a('stats.pickNow') : a('stats.nothingToPick') },
        { key: 'uplift', label: a('stats.uplift'), value: tot?.avgUpliftPts == null ? '—' : a('stats.upliftValue', { pts: Math.round(tot.avgUpliftPts * 10) / 10 }), sub: tot?.avgUpliftPts == null ? a('stats.upliftNone') : a('stats.upliftSub') },
        { key: 'extra', label: a('stats.extra'), value: tot?.extraReplies ? `≈ ${f.number(tot.extraReplies)}` : '—', sub: a('stats.extraSub') },
        { key: 'quarter', label: a('stats.quarter'), value: f.number(tot?.thisQuarter ?? 0), sub: tot?.thisQuarterClear ? a('stats.quarterSub', { count: tot.thisQuarterClear }) : a('stats.quarterNone') },
      ]} />
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 1000 }}>
          <HeadRow cols={COLS}><span>{a('cols.test')}</span><span>{a('cols.channel')}</span><span>{a('cols.testing')}</span><span>{a('cols.status')}</span><span>{a('cols.result')}</span><span>{a('cols.confidence')}</span><span /></HeadRow>
          {q.isLoading ? <Skeleton className="m-4 h-32" /> : tests.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{a('empty')}</p> : tests.map((r) => {
            const max = Math.max(0.0001, ...r.variants.map((x) => x.rate));
            const c = confidence(r);
            return (
              <BodyRow key={r.id} cols={COLS} min={72} className="cursor-pointer hover:bg-surface-sunken" onClick={() => router.push(`/${tenant}/marketing/ab-tests/${r.id}`)}>
                <span className="flex min-w-0 flex-col">
                  <Link href={`/${tenant}/marketing/ab-tests/${r.id}`} onClick={(e) => e.stopPropagation()} className="truncate font-semibold text-ink no-underline hover:underline">{r.name}</Link>
                  <span className="truncate text-[12px] text-slate">{r.channel === 'email' ? a('groupEmail', { percent: r.testPercent }) : a('group', { segment: r.segmentName ?? '—', percent: r.testPercent })}</span>
                </span>
                <ChannelLabel channel={r.channel} label={t(`channel.${r.channel}`)} />
                <span className="text-[13px] text-slate-strong">{a('testing', { variable: t(`variable.${r.variable}`), metric: metricName(r.metric) })}</span>
                <Pill tone={PHASE_TONE[r.phase]}>{a(`status.${r.phase}`)}</Pill>
                <span className="flex w-full flex-col gap-1">
                  {r.variants.slice(0, 4).map((x) => {
                    const lead = r.significant && r.leaderLabel === x.label;
                    return (
                      <span key={x.label} className="flex items-center gap-1.5 text-[12px] tabular-nums">
                        <span className="w-3 font-semibold text-slate-strong">{x.label}</span>
                        <Bar pct={(x.rate / max) * 100} tone={lead ? 'bg-jade' : 'bg-slate'} className="rounded-full" />
                        <span className={cn('w-10 text-right', lead && 'font-semibold')}>{x.sent ? pctText(x.rate) : '—'}</span>
                      </span>
                    );
                  })}
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className={cn('text-[13px] font-semibold tabular-nums', c.tone)}>{c.text}</span>
                  <span className="text-[12px] text-slate">{c.note}</span>
                </span>
                <span onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu align="end" trigger={<button type="button" aria-label={a('actions')} title={a('actions')} className="flex size-8 items-center justify-center rounded-[10px] text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={16} aria-hidden /></button>}
                    items={[{ label: a('open'), onSelect: () => router.push(`/${tenant}/marketing/ab-tests/${r.id}`) }, ...(r.phase === 'draft' && !r.legacy ? [{ label: a('delete'), danger: true, onSelect: () => del.mutate(r.id) }] : [])]} />
                </span>
              </BodyRow>
            );
          })}
        </div>
      </Surface>
      {d && d.learnings.length > 0 && (
        <div className="flex gap-3 rounded-[12px] bg-surface-sunken px-4 py-3 text-[13px] leading-normal text-slate-strong">
          <SparklesIcon size={16} className="mt-0.5 flex-none" aria-hidden />
          <span><span className="font-semibold text-ink">{a('learnt')}</span> {d.learnings.slice(0, 3).map(sentence).join(' ')}</span>
        </div>
      )}
      <NewTest open={creating} onOpenChange={setCreating} />
    </RelayPage>
  );
}
