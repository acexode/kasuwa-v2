'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Banner, Skeleton, Tag, CheckIcon, DownloadIcon, PlusIcon, RetryIcon, SandboxIcon, SendIcon, UploadIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';
import { Pill, relBtn, relPrimary } from '@/features/relay/relay-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { useData } from '@/features/settings/security/use-s1';
import { AsideCard, ToggleRow } from '@/features/settings/you-ui';
import { dateLabel } from '@/features/settings/ws-ui';

type Change = { collection: string; key: string; op: 'create' | 'update' | 'delete'; destructive: boolean; note?: string };
type Diff = { changes: Change[]; summary: { create: number; update: number; delete: number }; isEmpty: boolean };
type Sandbox = { id: string; name: string; status: 'DRAFT' | 'DEPLOYED'; maskedSample: boolean; createdAt: string; deployedAt: string | null; diff: Diff | null };
type DeployResult = { applied: string[]; skipped: string[]; sampleRecords: number };

/** Triggers a browser download of JSON text. */
export function downloadJson(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export const OP_COLOR = { create: 'green', update: 'orange', delete: 'gray' } as const;
const OP_GLYPH = { create: '+', update: '~', delete: '·' } as const;
const OP_TONE = { create: 'bg-jade-tint text-jade-text', update: 'bg-seg-track text-slate-strong', delete: 'bg-seg-track text-slate' } as const;

export function DiffList({ diff }: { diff: Diff }) {
  const t = useTranslations('sandboxes');
  if (diff.isEmpty) return <p className="m-0 text-[14px] text-slate">{t('noChanges')}</p>;
  return (
    <ul className="m-0 flex max-h-96 list-none flex-col overflow-auto p-0 text-[14px]" aria-label={t('changes')}>
      {diff.changes.map((c) => (
        <li key={`${c.collection}:${c.key}`} className="flex items-center gap-3 border-t border-divider py-3 first:border-t-0">
          <span aria-hidden className={`flex size-6 flex-none items-center justify-center rounded-[6px] text-[13px] font-semibold ${OP_TONE[c.op]}`}>{OP_GLYPH[c.op]}</span>
          <span className="inline-flex h-6 flex-none items-center rounded-[6px] bg-seg-track px-2 text-[12px] font-medium text-slate-strong">{c.collection}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{c.key}</span>
          <span className="text-[12px] text-slate">{c.note ? t('notApplied') : t(`op.${c.op}`)}</span>
        </li>
      ))}
    </ul>
  );
}

const panel = 'flex min-w-0 flex-col gap-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]';
const countOf = (d: Diff | null) => (d ? d.summary.create + d.summary.update + d.summary.delete : 0);

/** Settings page: export this workspace's configuration, import one as a sandbox, preview the diff, deploy. */
export function SandboxesPage() {
  const t = useTranslations('sandboxes');
  const tn = useTranslations('w20b');
  const locale = useLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const tenant = getTenant();
  const workspace = useData<{ name: string }>('/workspace');
  const file = useRef<HTMLInputElement>(null);
  const [sample, setSample] = useState(false);
  const [result, setResult] = useState<DeployResult | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const list = useQuery({ queryKey: qk(tenant, 'sandboxes'), queryFn: async () => (await api.get<{ data: Sandbox[] }>('/sandboxes')).data });
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(tenant, 'sandboxes') });

  const exportIt = useMutation({
    mutationFn: async () => (await api.get<{ data: unknown }>('/sandboxes/export', { query: sample ? { sampleObjects: 'company,person', sampleLimit: 25 } : {} })).data,
    onSuccess: (m) => downloadJson(`${tenant ?? 'workspace'}-config.json`, m),
    onError: (e) => notify.error(e, t('failed')),
  });
  const importIt = useMutation({
    mutationFn: async (f: File) => api.post('/sandboxes', { name: f.name.replace(/\.json$/i, ''), manifest: JSON.parse(await f.text()) as unknown }),
    onSuccess: () => { refresh(); notify.success(t('imported')); },
    onError: (e) => notify.error(e instanceof SyntaxError ? t('notJson') : e, t('failed')),
  });
  const discard = useMutation({
    mutationFn: async (s: Sandbox) => {
      if (!(await confirm({ title: t('discardTitle', { name: s.name }), confirmLabel: t('discard'), danger: true }))) return;
      await api.delete(`/sandboxes/${s.id}`);
      setPicked(null);
    },
    onSuccess: refresh,
    onError: (e) => notify.error(e, t('failed')),
  });
  const preview = useMutation({ mutationFn: (id: string) => api.post(`/sandboxes/${id}/preview`), onSuccess: refresh, onError: (e) => notify.error(e, t('failed')) });
  const deploy = useMutation({
    mutationFn: async (s: Sandbox) => {
      if (!(await confirm({ title: t('deployTitle', { name: s.name }), description: t('deployBody'), confirmLabel: t('deploy') }))) return null;
      return (await api.post<{ data: DeployResult }>(`/sandboxes/${s.id}/deploy`, { includeSample: s.maskedSample })).data;
    },
    onSuccess: (r) => { if (r) { setResult(r); refresh(); } },
    onError: (e) => notify.error(e, t('failed')),
  });

  const all = list.data ?? [];
  const drafts = all.filter((s) => s.status === 'DRAFT');
  const history = all.filter((s) => s.status === 'DEPLOYED');
  const current = drafts.find((s) => s.id === picked) ?? drafts[0];
  const ws = workspace.data?.name ?? tenant ?? '';
  const chooseFile = () => file.current?.click();

  return (
    <SettingsPage
      wide
      title={tn('sandboxes.title')}
      description={tn('sandboxes.description')}
      actions={<button type="button" className={`${relPrimary} !h-10 !rounded-control !px-4`} onClick={chooseFile}><PlusIcon size={14} aria-hidden />{tn('sandboxes.new')}</button>}
      aside={
        <AsideCard title={tn('sandboxes.how')}>
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {(['one', 'two', 'three'] as const).map((k, i) => (
              <li key={k} className="flex items-start gap-3 text-[13px] leading-normal">
                <span aria-hidden className="flex size-5 flex-none items-center justify-center rounded-full bg-seg-track text-[11px] font-semibold text-slate-strong">{i + 1}</span>
                <span>{tn(`sandboxes.step.${k}`)}</span>
              </li>
            ))}
          </ol>
        </AsideCard>
      }
    >
      <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label={t('chooseFile')} onChange={(e) => { const f = e.target.files?.[0]; if (f) importIt.mutate(f); e.target.value = ''; }} />

      {result && (
        <Banner tone="success" title={t('deployed', { count: result.applied.length })}>
          {result.sampleRecords > 0 && <p>{t('sampleCopied', { count: result.sampleRecords })}</p>}
          {result.skipped.length > 0 && <p className="text-sm text-fg-muted">{t('skipped', { count: result.skipped.length })}</p>}
        </Banner>
      )}

      {list.isPending ? <Skeleton className="h-24" /> : drafts.length === 0 ? (
        <section className={panel}><p className="m-0 text-[14px] text-slate">{t('empty')}</p><div><button type="button" className={relBtn} onClick={chooseFile}><UploadIcon size={14} aria-hidden />{t('import')}</button></div></section>
      ) : drafts.map((s) => {
        const n = countOf(s.diff);
        return (
          <button key={s.id} type="button" aria-pressed={current?.id === s.id} onClick={() => setPicked(s.id)}
            className={`flex items-center gap-4 rounded-card bg-surface p-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus ${current?.id === s.id ? 'shadow-[inset_0_0_0_2px_var(--k-jade)]' : 'shadow-[0_0_0_1px_var(--k-ring)]'}`}>
            <span aria-hidden className="flex size-11 flex-none items-center justify-center rounded-menu bg-champagne-tint text-champagne-text"><SandboxIcon size={20} /></span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[16px] font-semibold">{s.name}</span>
              <span className="text-[13px] text-slate">{tn('sandboxes.imported', { date: dateLabel(s.createdAt, locale) })}{s.maskedSample ? ` · ${tn('sandboxes.masked')}` : ''}</span>
            </span>
            {s.diff ? <Pill tone={n ? 'champagne' : 'neutral'}>{n ? tn('sandboxes.ready', { count: n }) : tn('sandboxes.matches')}</Pill> : null}
          </button>
        );
      })}

      {current && (
        <section className={panel} aria-label={tn('sandboxes.deployTitle', { name: current.name, workspace: ws })}>
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h2 className="m-0 text-[18px] font-semibold">{tn('sandboxes.deployTitle', { name: current.name, workspace: ws })}</h2>
              <span className="text-[13px] text-slate">{tn('sandboxes.deployHelp')}</span>
            </div>
            <button type="button" className={`${relBtn} !border-0 !bg-transparent`} disabled={preview.isPending} onClick={() => preview.mutate(current.id)}><RetryIcon size={14} aria-hidden />{t('refreshPreview')}</button>
            <button type="button" className={`${relBtn} !border-0 !bg-transparent`} disabled={discard.isPending} onClick={() => discard.mutate(current)}>{t('discard')}</button>
          </div>
          {current.diff ? <DiffList diff={current.diff} /> : <p className="m-0 text-[14px] text-slate">{tn('sandboxes.noPreview')}</p>}
          <div className="flex flex-wrap items-center gap-3 border-t border-divider pt-4">
            <span className="flex flex-1 items-center gap-2 text-[13px] text-slate">
              <CheckIcon size={14} aria-hidden className="text-jade-text" />
              {current.diff ? tn('sandboxes.summary', { add: current.diff.summary.create, update: current.diff.summary.update, only: current.diff.summary.delete }) : tn('sandboxes.noPreview')}
            </span>
            <button type="button" className={relPrimary} disabled={deploy.isPending || !current.diff || current.diff.isEmpty} onClick={() => deploy.mutate(current)}>
              <SendIcon size={14} aria-hidden />{current.diff ? tn('sandboxes.deployN', { count: countOf(current.diff) }) : t('deploy')}
            </button>
          </div>
        </section>
      )}

      <section className={panel}>
        <h2 className="m-0 text-[18px] font-semibold">{tn('sandboxes.history')}</h2>
        {history.length === 0 ? <p className="m-0 text-[14px] text-slate">{tn('sandboxes.historyNone')}</p> : (
          <ul className="m-0 flex list-none flex-col p-0">
            {history.map((s) => (
              <li key={s.id} className="flex items-center gap-3 border-t border-divider py-3 text-[14px] first:border-t-0">
                <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{tn('sandboxes.changes', { count: countOf(s.diff) })}</b> · {s.name}</span>
                {s.maskedSample && <Tag color="blue">{t('masked')}</Tag>}
                <span className="text-[13px] text-slate">{dateLabel(s.deployedAt ?? s.createdAt, locale)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={panel}>
        <div className="flex flex-col gap-0.5"><h2 className="m-0 text-[18px] font-semibold">{tn('sandboxes.copy')}</h2><span className="text-[13px] text-slate">{tn('sandboxes.copyHelp')}</span></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={relBtn} disabled={exportIt.isPending} onClick={() => exportIt.mutate()}><DownloadIcon size={14} aria-hidden />{tn('sandboxes.download')}</button>
          <button type="button" className={relBtn} disabled={importIt.isPending} onClick={chooseFile}><UploadIcon size={14} aria-hidden />{tn('sandboxes.importFile')}</button>
        </div>
        <ToggleRow title={tn('sandboxes.sample')} hint={tn('sandboxes.sampleHint')} checked={sample} onChange={setSample} />
      </section>
    </SettingsPage>
  );
}
