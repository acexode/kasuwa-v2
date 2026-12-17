'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { Dialog, DownloadIcon, DropdownMenu, EmptyState, Field, GlobeTimezoneIcon, Input, MoreIcon, PlusIcon, Select, Skeleton, SparklesIcon, WarningIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { CallCentreNav } from '@/features/relay/call-centre-nav';
import { ghostIconBtn } from '@/features/relay/detail-ui';
import { BodyRow, FilterChip, HeadRow, Initials, Pill, RelayHeader, RelayPage, SearchBox, Surface, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { ApprovalTag, type ClientApproval } from './client-approval';
import { useConfirm } from '@/shell/confirm';

export type ScriptSummary = {
  id: string; name: string; queue: string | null; campaign: string | null; direction: 'INBOUND' | 'OUTBOUND' | 'BOTH' | null; clientApproval?: ClientApproval;
  liveVersion: number | null; latestVersion: number | null; hasUnpublishedChanges: boolean; draftOnly: boolean; steps: number;
  languages: { code: string; pct: number }[]; calls30d: number; completedPct: number | null; editedBy: string | null; editedAt: string;
};

const COLS = 'minmax(0,1.6fr) 220px 168px 64px 96px 104px 160px 40px';

/** Pure: "2 d ago" style age from an ISO time, using the supplied unit words. */
export function shortAgo(iso: string, now: number, w: { now: string; min: string; h: string; d: string; wk: string; ago: string }): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return w.now;
  const [n, unit] = mins < 60 ? [mins, w.min] : mins < 1440 ? [Math.floor(mins / 60), w.h] : mins < 10_080 ? [Math.floor(mins / 1440), w.d] : [Math.floor(mins / 10_080), w.wk];
  return w.ago.replace('{n}', String(n)).replace('{unit}', unit);
}

/** Pure: whether the script has anything unpublished (a newer draft, or never published at all). */
export const hasUnpublished = (s: Pick<ScriptSummary, 'hasUnpublishedChanges' | 'draftOnly'>): boolean => s.hasUnpublishedChanges || s.draftOnly;

const emptyGraph = (greeting: string, closing: string) => ({
  start: 'say1',
  nodes: [{ id: 'say1', type: 'say', name: greeting.slice(0, 40), text: greeting, next: 'end1' }, { id: 'end1', type: 'end', name: closing, text: closing }],
});

/** Call centre · Scripts: every script with where it runs, how it is doing and what is unpublished. */
export function ScriptsPage() {
  const t = useTranslations('callCentre.scripts');
  const tAgo = useTranslations('callCentre.ago');
  const confirm = useConfirm();
  const router = useRouter();
  const tenant = getTenant();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [runsOn, setRunsOn] = useState('');
  const [lang, setLang] = useState('');
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const list = useQuery({
    queryKey: qk(tenant, 'cc', 'scripts'),
    queryFn: async () => (await api.get<{ data: ScriptSummary[] }>('/scripts')).data,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(tenant, 'cc', 'scripts') });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/scripts/${id}`), onSuccess: () => { notify.success(t('deleted')); refresh(); }, onError: (e) => notify.error(e) });
  const all = list.data ?? [];
  const now = Date.now();
  const ago = (iso: string) => shortAgo(iso, now, { now: tAgo('now'), min: tAgo('min'), h: tAgo('h'), d: tAgo('d'), wk: tAgo('wk'), ago: tAgo.raw('ago') as string });

  const published = all.filter((s) => s.liveVersion !== null).length;
  const unpublished = all.filter(hasUnpublished).length;
  const drafts = all.filter((s) => s.draftOnly).length;
  const subtitle = all.length ? t('subtitle', { published, unpublished, drafts }) : t('subtitleEmpty');

  const targets = useMemo(() => [...new Set(all.map((s) => s.queue ?? s.campaign).filter((v): v is string => !!v))].sort(), [all]);
  const langs = useMemo(() => [...new Set(all.flatMap((s) => s.languages.map((l) => l.code)))].sort(), [all]);
  const rows = all.filter((s) => {
    if (q.trim() && !s.name.toLowerCase().includes(q.trim().toLowerCase())) return false;
    if (status === 'published' && s.liveVersion === null) return false;
    if (status === 'draft' && !s.draftOnly) return false;
    if (status === 'unpublished' && !hasUnpublished(s)) return false;
    if (runsOn && (s.queue ?? s.campaign) !== runsOn) return false;
    if (lang && !s.languages.some((l) => l.code === lang)) return false;
    return true;
  });

  const exportScript = async (s: ScriptSummary) => {
    const d = (await api.get<{ data: { name: string; queue: string | null; direction: string | null; versions: { graph: unknown }[] } }>(`/scripts/${s.id}`)).data;
    const blob = new Blob([JSON.stringify({ name: d.name, queue: d.queue, direction: d.direction, graph: d.versions[0]?.graph ?? null }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${d.name.replace(/[^\w-]+/g, '-').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importFile = async (file: File) => {
    try {
      let j: { name?: string; queue?: string | null; direction?: 'INBOUND' | 'OUTBOUND' | 'BOTH' | null; graph?: unknown };
      try { j = JSON.parse(await file.text()) as typeof j; } catch { throw new Error(t('importBad')); }
      if (!j.name || !j.graph) throw new Error(t('importBad'));
      const made = (await api.post<{ data: { id: string } }>('/scripts', { name: j.name, queue: j.queue ?? null, direction: j.direction ?? null })).data;
      await api.post(`/scripts/${made.id}/versions`, { graph: j.graph });
      notify.success(t('imported'));
      router.push(`/${tenant}/scripts/${made.id}`);
    } catch (e) { notify.error(e); }
  };

  return (
    <RelayPage>
      <CallCentreNav current="scripts" />
      <RelayHeader
        title={t('title')}
        count={all.length || undefined}
        subtitle={subtitle}
        actions={(
          <>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden aria-label={t('import')} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
            <button type="button" className={relBtn} onClick={() => fileRef.current?.click()}><DownloadIcon size={16} aria-hidden />{t('import')}</button>
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} aria-hidden />{t('new')}</button>
          </>
        )}
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder={t('search')} className="w-[280px]" />
        <FilterChip label={t('col.status')} value={status} options={['published', 'unpublished', 'draft'].map((v) => ({ value: v, label: t(`statusOption.${v}`) }))} onChange={setStatus} anyLabel={t('anyStatus')} idle={t('filterStatus')} />
        <FilterChip label={t('filterRunsOn')} value={runsOn} options={targets.map((v) => ({ value: v, label: v }))} onChange={setRunsOn} anyLabel={t('anyRunsOn')} prefix={false} />
        <FilterChip label={t('filterLanguage')} value={lang} options={langs.map((v) => ({ value: v, label: v.toUpperCase() }))} onChange={setLang} anyLabel={t('anyLanguage')} icon={<GlobeTimezoneIcon size={14} aria-hidden />} prefix={false} />
      </div>
      <Surface>
        <div role="table" aria-label={t('title')} className="max-lg:overflow-x-auto">
          <div className="max-lg:min-w-[980px]">
            <HeadRow cols={COLS}>
              <span>{t('col.script')}</span><span>{t('col.status')}</span><span>{t('col.languages')}</span><span className="text-right">{t('col.steps')}</span>
              <span className="text-right">{t('col.calls')}</span><span className="text-right">{t('col.completed')}</span><span>{t('col.edited')}</span><span />
            </HeadRow>
            {list.isLoading && <div className="p-4"><Skeleton className="h-40" /></div>}
            {rows.map((s) => {
              const target = s.queue ?? s.campaign;
              const dir = s.direction ? t(`direction.${s.direction}`) : null;
              return (
                <BodyRow key={s.id} cols={COLS} min={63}>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <Link href={`/${tenant}/scripts/${s.id}`} className="truncate font-semibold text-ink no-underline hover:underline">{s.name}</Link>
                    {target ? (
                      <span className="truncate text-[12px] text-slate">{s.queue ? [s.queue, dir].filter(Boolean).join(' · ') : [t('campaign'), dir].filter(Boolean).join(' · ')}</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[12px] text-champagne-text"><WarningIcon size={12} aria-hidden />{t('unassigned')}</span>
                    )}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {s.liveVersion !== null ? <Pill tone="jade">{t('published', { v: s.liveVersion })}</Pill> : <Pill tone="neutral">{t('draft')}</Pill>}
                    {hasUnpublished(s) && <Pill tone="champagne">{t('unpublishedChanges')}</Pill>}
                    <ApprovalTag approval={s.clientApproval} />
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {s.languages.map((l) => (
                      <span key={l.code} title={t('translated', { code: l.code.toUpperCase(), pct: l.pct })} className="inline-flex h-6 items-center gap-1 rounded-[3px] bg-divider px-1.5 text-[12px] font-semibold text-slate-strong tabular-nums">
                        {l.code.toUpperCase()}<span className={cn('font-medium', l.pct < 100 ? 'text-champagne-text' : 'text-slate')}>{l.pct}%</span>
                      </span>
                    ))}
                  </span>
                  <span className="text-right tabular-nums">{s.steps}</span>
                  <span className="text-right tabular-nums">{s.calls30d ? s.calls30d.toLocaleString() : s.liveVersion === null ? '—' : '0'}</span>
                  <span className="text-right tabular-nums">{s.completedPct === null ? '—' : `${s.completedPct}%`}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    {s.editedBy ? <Initials name={s.editedBy} /> : null}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{s.editedBy ?? '—'}</span>
                      <span className="truncate text-[12px] text-slate">{ago(s.editedAt)}</span>
                    </span>
                  </span>
                  <DropdownMenu
                    trigger={<button type="button" aria-label={t('actions')} title={t('actions')} className={cn(ghostIconBtn, 'size-8')}><MoreIcon size={18} strokeWidth={1.9} aria-hidden /></button>}
                    items={[
                      { label: t('open'), onSelect: () => router.push(`/${tenant}/scripts/${s.id}`) },
                      { label: t('export'), onSelect: () => void exportScript(s) },
                      { label: t('delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('confirmDelete', { name: s.name }), danger: true, confirmLabel: t('delete') })) remove.mutate(s.id); } },
                    ]}
                  />
                </BodyRow>
              );
            })}
            {list.isSuccess && !rows.length && (
              <div className="p-8"><EmptyState title={all.length ? t('noMatch') : t('empty')} description={all.length ? undefined : t('emptyHint')} /></div>
            )}
          </div>
        </div>
      </Surface>
      <div className="flex gap-3 rounded-card bg-surface px-5 py-4 text-[13px] leading-normal text-slate-strong shadow-[0_0_0_1px_var(--k-ring)]">
        <SparklesIcon size={16} className="flex-none text-slate-strong" aria-hidden />
        <span><span className="font-semibold text-ink">{t('noteTerm')}</span> {t('noteBody')}</span>
      </div>
      <NewScriptDialog open={creating} onClose={() => setCreating(false)} onCreated={(id) => router.push(`/${tenant}/scripts/${id}`)} />
    </RelayPage>
  );
}

function NewScriptDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useTranslations('callCentre.scripts.create');
  const [name, setName] = useState('');
  const [queue, setQueue] = useState('');
  const [direction, setDirection] = useState('INBOUND');
  const queues = useQuery({ queryKey: qk(getTenant(), 'routing', 'queues'), enabled: open, queryFn: async () => (await api.get<{ data: { id: string; name: string }[] }>('/routing/queues')).data });
  const create = useMutation({
    mutationFn: async () => {
      const made = (await api.post<{ data: { id: string } }>('/scripts', { name: name.trim(), queue: queue || null, direction })).data;
      await api.post(`/scripts/${made.id}/versions`, { graph: emptyGraph(t('firstLine'), t('lastLine')) });
      return made.id;
    },
    onSuccess: (id) => { setName(''); onClose(); onCreated(id); },
    onError: (e) => notify.error(e),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      footer={<><button type="button" className={relBtn} onClick={onClose}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>{t('submit')}</button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
        <Field label={t('runsOn')}>{(id) => <Select id={id} value={queue || '__none'} onValueChange={(v) => setQueue(v === '__none' ? '' : v)} options={[{ value: '__none', label: (queues.data ?? []).length ? t('anyQueue') : t('noQueue') }, ...(queues.data ?? []).map((x) => ({ value: x.name, label: x.name }))]} />}</Field>
        <Field label={t('direction')}>{(id) => <Select id={id} value={direction} onValueChange={setDirection} options={(['INBOUND', 'OUTBOUND', 'BOTH'] as const).map((v) => ({ value: v, label: t(`dir.${v}`) }))} />}</Field>
      </div>
    </Dialog>
  );
}
