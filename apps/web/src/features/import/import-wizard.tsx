'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Breadcrumb, Button, CheckIcon, ChevronRightIcon, cn, Field, Input, NumberInput, ProgressBar, Select, Spinner } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { useObjectMeta } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { applyTemplate, toTemplate, uploadImportFile, type ColumnMapping, type ImportJob, type ImportPreview, type Validation } from './import-api';

type Step = 'upload' | 'sheet' | 'map' | 'run' | 'results';
const STEPS: Step[] = ['upload', 'sheet', 'map', 'run', 'results'];

const SUB: Record<string, [string, string][]> = {
  FULL_NAME: [['firstName', 'First name'], ['lastName', 'Last name']],
  EMAILS: [['primaryEmail', 'Primary email']],
  PHONES: [['primaryPhoneNumber', 'Primary phone']],
  LINKS: [['primaryLinkUrl', 'URL']],
  CURRENCY: [['amount', 'Amount'], ['currencyCode', 'Currency code']],
  ADDRESS: [['street1', 'Street'], ['city', 'City'], ['lga', 'LGA'], ['state', 'State'], ['postcode', 'Postcode'], ['country', 'Country']],
};

/** Everything a file column can be mapped to: whole fields, plus the sub-fields of composite fields. */
export function targetOptions(fields: ImportPreview['fields']): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (const f of fields) {
    out.push({ value: f.apiName, label: f.label });
    for (const [k, l] of SUB[f.type] ?? []) out.push({ value: `${f.apiName}.${k}`, label: `${f.label} › ${l}` });
  }
  return out;
}

type Preflight = { ok: boolean; warnings: { code: string; severity: 'high' | 'medium' | 'info'; message: string }[] };

/** Picks the field to recognise an existing record by when none is chosen yet: email, then phone, then the first mapped column. */
export function defaultMatchTarget(mapping: ColumnMapping[]): string {
  const mapped = mapping.map((m) => m.target).filter((x): x is string => !!x);
  return mapped.find((x) => x.startsWith('emails.')) ?? mapped.find((x) => x.startsWith('phones.')) ?? mapped[0] ?? '';
}

type Template = { id: string; name: string; mapping: { header: string; target: string | null }[]; options: Record<string, unknown> };

export function ImportWizard({ object }: { object: string }) {
  const t = useTranslations('import');
  const tm = useTranslations('migration');
  const router = useRouter();
  const { tenant } = useParams<{ tenant: string }>();
  const meta = useObjectMeta(object);
  const [step, setStep] = useState<Step>('upload');
  const [job, setJob] = useState<(ImportJob & { sheets?: string[] }) | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping[]>([]);
  const [sheet, setSheet] = useState<string | null>(null);
  const [headerRow, setHeaderRow] = useState(1);
  const [dedup, setDedup] = useState<'create' | 'skip' | 'update'>('create');
  const [matchOn, setMatchOn] = useState<string>('');
  const [validation, setValidation] = useState<Validation | null>(null);
  const [busy, setBusy] = useState(false);
  const [tplName, setTplName] = useState('');
  const [presetNote, setPresetNote] = useState<{ matched: number; unmatched: number } | null>(null);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [queuedPolls, setQueuedPolls] = useState(0);
  const [riskOk, setRiskOk] = useState(false);
  const [presetId, setPresetId] = useState<string | undefined>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const templates = useQuery({
    queryKey: ['import-templates', meta.data?.id],
    enabled: !!meta.data?.id && step === 'map',
    queryFn: async () => (await api.get<ListResponse<Template>>('/import-templates', { query: { objectId: meta.data!.id } })).data,
  });

  const presets = useQuery({
    queryKey: ['import-presets', object],
    enabled: step === 'map',
    queryFn: async () => (await api.get<ListResponse<{ id: string; label: string }>>('/import-presets', { query: { object } })).data,
  });

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { notify.error(e); } finally { setBusy(false); }
  };

  const loadPreview = async (id: string, s: string | null, h: number) => {
    const p = (await api.get<ItemResponse<ImportPreview>>(`/imports/${id}/preview`, { query: { sheet: s ?? undefined, headerRow: h } })).data;
    setPreview(p);
    setMapping(p.suggestedMapping);
    return p;
  };

  const onFile = (file: File) => guard(async () => {
    const j = await uploadImportFile(object, file);
    setJob(j);
    const p = await loadPreview(j.id, j.sheet, 1);
    setSheet(p.sheet);
    setHeaderRow(1);
    const first = p.duplicateCriteria[0];
    if (first) setMatchOn(first.join(','));
    setStep('sheet');
  });

  const configure = async () => {
    const options = { dedup, matchOn: matchOn ? matchOn.split(',').filter(Boolean) : undefined };
    return (await api.put<ItemResponse<ImportJob>>(`/imports/${job!.id}/config`, { sheet, headerRow, mapping, options })).data;
  };

  const applyPreset = (id: string) => guard(async () => {
    setPresetId(id);
    const r = (await api.post<ItemResponse<{ mapping: ColumnMapping[]; matched: unknown[]; unmatchedHeaders: string[] }>>(`/imports/${job!.id}/apply-preset`, { presetId: id })).data;
    setMapping(r.mapping);
    setPresetNote({ matched: r.matched.length, unmatched: r.unmatchedHeaders.length });
  });

  const startRun = () => guard(async () => {
    await configure();
    const pf = (await api.get<ItemResponse<Preflight>>(`/imports/${job!.id}/preflight`, { query: { presetId } })).data;
    setPreflight(pf);
    if (!pf.ok && !riskOk) return; // high-severity warning: the person must tick the box and press Import again
    await api.post(`/imports/${job!.id}/start`);
    setStep('run');
    // A failed status check (API restarting, flaky network) must not end the progress view: the import keeps running server-side.
    let failures = 0;
    const poll = () => {
      timer.current = setTimeout(async () => {
        try {
          const j = (await api.get<ItemResponse<ImportJob>>(`/imports/${job!.id}`)).data;
          failures = 0;
          setJob((o) => ({ ...o, ...j }));
          setQueuedPolls((n) => (j.status === 'QUEUED' ? n + 1 : 0));
          if (j.status === 'DONE' || j.status === 'FAILED') setStep('results');
          else poll();
        } catch (e) {
          if (++failures === 3) notify.error(e);
          poll();
        }
      }, failures ? Math.min(800 * 2 ** failures, 10_000) : 800);
    };
    poll();
  });

  const targets = useMemo(() => targetOptions(preview?.fields ?? []), [preview]);
  const mappedCount = mapping.filter((m) => m.target).length;
  const NONE = '__none__';
  const stepIdx = STEPS.indexOf(step);
  const total = job?.totalRows ?? preview?.totalRows ?? null;
  const pct = total ? Math.min(100, Math.round(((job?.processedRows ?? 0) / total) * 100)) : 0;
  const unmatched = preview ? preview.header.length - mappedCount : 0;
  const sample = (i: number) => (preview?.rows.slice(0, 2) ?? []).map((r) => String(r.cells[i] ?? '')).filter(Boolean).join(' · ');
  const labelOf = (target: string | null) => targets.find((x) => x.value === target)?.label ?? target ?? '';

  return (
    <div className="flex h-full w-full flex-col overflow-auto">
      <BreadcrumbSlot>
        <Breadcrumb navLabel={t('breadcrumb')} items={[{ label: meta.data?.labelPlural ?? object, href: `/${tenant}/objects/${object}` }, { label: t('import') }]} />
      </BreadcrumbSlot>
      <div className="flex items-end gap-4 border-b border-ring px-8 pb-4 pt-[18px] max-sm:px-4">
        <ol className="flex flex-1 gap-1.5" aria-label={t('steps')}>
          {STEPS.map((s, i) => {
            const cur = i === stepIdx;
            const done = i < stepIdx;
            return (
              <li key={s} aria-current={cur ? 'step' : undefined} className="flex flex-1 flex-col gap-1.5">
                <span className="flex h-1 items-end">
                  <span className={cn('block w-full rounded-[1px]', cur ? 'h-1 bg-jade' : done ? 'h-0.5 bg-slate-strong' : 'h-0.5 bg-ring-control')} />
                </span>
                <span className="inline-flex items-center gap-1 text-[12.5px]">
                  {done && <CheckIcon size={12} strokeWidth={2.4} className="text-slate" />}
                  <span className={cur ? 'font-semibold text-fg' : 'font-medium text-slate'}>{i + 1} · {t(`step.${s}`)}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-[18px] px-8 pb-9 pt-7 max-sm:px-4">
        <div>
          <span className="text-xs font-medium tracking-[0.06em] text-champagne-text">{t('stepOf', { n: stepIdx + 1, total: STEPS.length, name: t(`step.${step}`).toUpperCase() })}</span>
          <h1 className="mb-1.5 mt-2 text-[length:var(--k-type-display,32px)] font-semibold leading-[1.15] tracking-[-0.025em] max-sm:text-2xl">{t(`title.${step}`)}</h1>
          {step === 'map' && job && preview ? (
            <p className="m-0 text-[15px] text-slate-strong">
              <span className="font-mono text-sm">{job.fileName}</span> · {t('rowsAndColumns', { rows: preview.totalRows ?? job.totalRows ?? preview.rows.length, columns: preview.header.length })} {t('matchedSummary', { matched: mappedCount, need: unmatched })}
            </p>
          ) : (
            <p className="m-0 text-[15px] text-slate-strong">{t(`lead.${step}`)}</p>
          )}
        </div>

        {step === 'upload' && (
          <section className="flex flex-col items-start gap-3">
            <label className="flex w-full max-w-[720px] cursor-pointer flex-col items-center gap-2 rounded-card border-2 border-dashed border-ring-control p-10 text-[15px] hover:bg-surface-hover">
              <span>{busy ? <Spinner /> : t('chooseFile')}</span>
              <span className="text-[13px] text-slate">{t('uploadHint')}</span>
              <input type="file" accept=".csv,.tsv,.txt,.xlsx" className="sr-only" aria-label={t('chooseFile')} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} />
            </label>
          </section>
        )}

        {step === 'sheet' && preview && (
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              {preview.sheets.length > 1 && (
                <Field label={t('sheet')}>{(id) => <Select id={id} value={sheet ?? undefined} options={preview.sheets.map((s) => ({ value: s, label: s }))} onValueChange={(s) => { setSheet(s); void guard(async () => void (await loadPreview(job!.id, s, headerRow))); }} />}</Field>
              )}
              <Field label={t('headerRow')} hint={t('headerRowHint')}>
                {(id) => <NumberInput id={id} className="w-20" min={1} max={100} value={headerRow} onValueChange={(n) => { const h = n ?? 1; setHeaderRow(h); void guard(async () => void (await loadPreview(job!.id, sheet, h))); }} />}
              </Field>
            </div>
            <PreviewTable header={preview.header} rows={preview.rows.slice(0, 8)} caption={t('previewCaption')} />
            <div className="flex justify-end"><Button variant="primary" disabled={!preview.header.length} onClick={() => setStep('map')} className="!h-[42px] !rounded-control !px-[18px] !text-[14.5px]">{t('next')}</Button></div>
          </section>
        )}

        {step === 'map' && preview && (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-7 max-lg:grid-cols-1">
              <div className="flex flex-col gap-3">
                <div role="table" aria-label={t('mapCaption')} className="overflow-hidden rounded-control shadow-[inset_0_0_0_1px_var(--k-ring)]">
                  <div role="row" className="grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1.1fr)_140px] gap-3.5 border-b border-ring bg-field px-4 py-2.5 text-xs font-medium tracking-[0.06em] text-slate max-sm:hidden">
                    <span role="columnheader">{t('colFile')}</span><span /><span role="columnheader">{t('colField')}</span><span role="columnheader">{t('colMatch')}</span>
                  </div>
                  {preview.header.map((h, i) => {
                    const target = mapping[i]?.target ?? null;
                    const matched = !!target;
                    return (
                      <div key={i} role="row" className={cn('grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1.1fr)_140px] items-center gap-3.5 border-b border-divider px-4 py-3 last:border-b-0 max-sm:grid-cols-1', !matched && 'bg-champagne-tint')}>
                        <span role="cell" className="flex min-w-0 flex-col gap-[3px]">
                          <span className="font-mono text-[13px] font-semibold">{h || t('unnamed', { n: i + 1 })}</span>
                          <span className="truncate text-[12.5px] text-slate">{sample(i)}</span>
                        </span>
                        <span aria-hidden className="text-slate max-sm:hidden"><ChevronRightIcon size={16} /></span>
                        <span role="cell" className="flex min-w-0 flex-col gap-1">
                          <Select
                            aria-label={t('mapColumn', { column: h })}
                            className={cn('!h-[34px] !rounded-menu !bg-surface !px-2.5 !text-[13.5px]', !matched && '!shadow-[inset_0_0_0_1.5px_var(--k-champagne)]')}
                            value={target ?? NONE}
                            placeholder={t('chooseField')}
                            onValueChange={(v) => setMapping((m) => m.map((x, j) => (j === i ? { ...x, target: v === NONE ? null : v } : x)))}
                            options={[{ value: NONE, label: t('doNotImport') }, ...targets]}
                          />
                        </span>
                        <span role="cell" className={cn('inline-flex items-center gap-1.5 text-[12.5px] font-semibold', matched ? 'text-jade-text' : 'text-champagne-text')}>
                          <span aria-hidden className={cn('size-1.5 rounded-full', matched ? 'bg-jade' : 'bg-champagne')} />
                          {matched ? t('matched') : t('notMatched')}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {(presets.data?.length ?? 0) > 0 && (
                  <div className="flex flex-col gap-2">
                    <Select aria-label={tm('preset')} placeholder={tm('presetPlaceholder')} className="!w-72" onValueChange={(id) => void applyPreset(id)} options={presets.data!.map((x) => ({ value: x.id, label: x.label }))} />
                    {presetNote && <Banner tone="warning" title={tm('presetApplied', { matched: presetNote.matched, unmatched: presetNote.unmatched })}>{tm('presetUnverified')}</Banner>}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {(templates.data?.length ?? 0) > 0 && (
                    <Select aria-label={t('applyTemplate')} placeholder={t('applyTemplate')} className="!w-56" onValueChange={(id) => { const tp = templates.data!.find((x) => x.id === id); if (tp) setMapping(applyTemplate(preview.header, tp.mapping)); }} options={templates.data!.map((x) => ({ value: x.id, label: x.name }))} />
                  )}
                  <Input aria-label={t('templateName')} placeholder={t('templateName')} className="w-56" value={tplName} onChange={(e) => setTplName(e.target.value)} />
                  <Button variant="secondary" disabled={!tplName.trim() || !mappedCount} onClick={() => void guard(async () => { await api.post('/import-templates', { objectId: meta.data!.id, name: tplName.trim(), mapping: toTemplate(preview.header, mapping) }); setTplName(''); await templates.refetch(); notify.success(t('templateSaved')); })}>{t('saveTemplate')}</Button>
                </div>
              </div>

              <aside className="flex flex-col gap-[18px]">
                <section className="flex flex-col" role="radiogroup" aria-label={t('duplicates')}>
                  <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('duplicatesHeading')}</span>
                  {(['update', 'skip', 'create'] as const).map((d) => (
                    <label key={d} className="flex cursor-pointer gap-2.5 border-b border-divider py-3">
                      <input type="radio" name="dedup" className="sr-only" checked={dedup === d} onChange={() => { setDedup(d); if (d !== 'create' && !matchOn) setMatchOn(defaultMatchTarget(mapping)); }} />
                      <span aria-hidden className={cn('mt-0.5 size-4 flex-none rounded-full bg-surface', dedup === d ? 'shadow-[inset_0_0_0_5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-text-disabled)]')} />
                      <span className="flex flex-col gap-0.5">
                        <span className="text-sm font-semibold">{t(`dedup.${d}`)}{d === 'update' && <span className="ml-2 text-xs font-medium text-slate">{t('recommended')}</span>}</span>
                        <span className="text-[13px] leading-normal text-slate-strong">{t(`dedupHint.${d}`)}</span>
                      </span>
                    </label>
                  ))}
                  {dedup !== 'create' && (
                    <div className="pt-3">
                      <Field label={t('matchOn')} hint={t('matchOnHint')}>
                        {(id) => <Select id={id} value={matchOn || undefined} placeholder={t('matchOnPlaceholder')} onValueChange={setMatchOn} options={mapping.filter((m) => m.target).map((m) => ({ value: m.target!, label: labelOf(m.target) }))} />}
                      </Field>
                    </div>
                  )}
                </section>
                <section className="flex flex-col gap-1.5 rounded-control bg-field px-4 py-3.5">
                  <span className="text-[11px] font-semibold tracking-[0.08em] text-slate">{t('willHappen')}</span>
                  <div className="flex justify-between py-1 text-sm"><span className="text-slate-strong">{t('rowsInFile')}</span><span className="font-semibold tabular-nums">{preview.totalRows ?? job?.totalRows ?? preview.rows.length}</span></div>
                  <div className="flex justify-between py-1 text-sm"><span className="text-slate-strong">{t('columnsMapped')}</span><span className="font-semibold tabular-nums">{mappedCount}</span></div>
                  {validation && (
                    <div role="status" className="flex flex-col gap-1">
                      <div className="flex justify-between py-1 text-sm"><span className="text-slate-strong">{t('looksFine')}</span><span className="font-semibold tabular-nums">{validation.valid}</span></div>
                      <div className="flex justify-between py-1 text-sm"><span className="text-slate-strong">{t('haveProblems')}</span><span className="font-semibold tabular-nums">{validation.invalid}</span></div>
                      {validation.errors.length > 0 && (
                        <ul className="m-0 max-h-40 list-none overflow-auto p-0 text-[12.5px] text-status-critical-text">
                          {validation.errors.map((e) => <li key={e.rowNumber}>{t('rowError', { row: e.rowNumber })} {e.errors.join('; ')}</li>)}
                        </ul>
                      )}
                    </div>
                  )}
                  <Button variant="secondary" size="sm" disabled={busy || !mappedCount} className="mt-1 self-start" onClick={() => void guard(async () => { await configure(); setValidation((await api.post<ItemResponse<Validation>>(`/imports/${job!.id}/validate-all`)).data); })}>{t('validate')}</Button>
                </section>
              </aside>
            </div>
            {preflight && preflight.warnings.filter((w) => w.severity !== 'info').length > 0 && (
              <Banner tone={preflight.ok ? 'warning' : 'danger'} title={tm('preflightTitle')} action={<a className="underline" href={`/${tenant}/migration`}>{tm('preflightLink')}</a>}>
                <ul className="m-0 list-disc pl-5">{preflight.warnings.filter((w) => w.severity !== 'info').map((w) => <li key={w.code}>{w.message}</li>)}</ul>
                {!preflight.ok && (
                  <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={riskOk} onChange={(e) => setRiskOk(e.target.checked)} />{tm('preflightConfirm')}</label>
                )}
              </Banner>
            )}
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setStep('sheet')} className="text-sm text-slate-strong hover:underline">← {t('chooseDifferent')}</button>
              <span className="flex-1" />
              {unmatched > 0 && <span className="text-[13px] text-champagne-text">{t('needDecision', { count: unmatched })}</span>}
              <Button variant="primary" disabled={busy || !mappedCount || (dedup !== 'create' && !matchOn)} onClick={startRun} className="!h-[42px] !rounded-control !px-[18px] !text-[14.5px]">{t('importRows', { count: preview.totalRows ?? job?.totalRows ?? preview.rows.length })}</Button>
            </div>
          </>
        )}

        {step === 'run' && job && (
          <section className="flex max-w-[720px] flex-col gap-3" aria-live="polite">
            <ProgressBar label={t('importing')} value={job.status === 'DONE' ? 100 : pct} />
            <p className="m-0">{t('progress', { done: job.processedRows, total: total ?? '…' })}</p>
            {job.status === 'QUEUED' && queuedPolls >= 10 && <Banner tone="warning" title={tm('waitingForWorker')}>{tm('waitingForWorkerHint')}</Banner>}
          </section>
        )}

        {step === 'results' && job && (
          <section className="flex max-w-[720px] flex-col gap-3">
            {job.status === 'FAILED' ? <Banner tone="danger" title={t('failed')}>{job.error}</Banner> : <Banner tone="success" title={t('done')}>{t('doneSummary', { created: job.createdRows, updated: job.updatedRows, skipped: job.skippedRows, errors: job.errorRows })}</Banner>}
            <div className="flex gap-2">
              {job.errorRows > 0 && <a href={`/api/v1/imports/${job.id}/rejected`} onClick={(e) => { e.preventDefault(); void downloadRejected(job.id); }}><Button variant="secondary">{t('downloadRejected', { count: job.errorRows })}</Button></a>}
              <Button variant="primary" onClick={() => router.push(`/${tenant}/objects/${object}`)}>{t('viewRecords')}</Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** The rejected-rows file needs the auth header, so it is fetched and saved as a blob. */
async function downloadRejected(id: string) {
  const { getAccessToken, getTenant } = await import('@/lib/api');
  const res = await fetch(`/api/v1/imports/${id}/rejected`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ''}`, 'X-Kasuwa-Tenant': getTenant() ?? '' } });
  if (!res.ok) return notify.error(new Error(res.statusText));
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = 'rejected-rows.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function PreviewTable({ header, rows, caption }: { header: string[]; rows: { rowNumber: number; cells: unknown[] }[]; caption: string }) {
  return (
    <div className="overflow-auto rounded-md border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-muted"><tr>{header.map((h, i) => <th key={i} className="p-1.5 text-left font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.rowNumber} className="border-t border-border">{header.map((_, i) => <td key={i} className="max-w-48 truncate p-1.5">{String(r.cells[i] ?? '')}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
