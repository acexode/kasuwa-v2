'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Breadcrumb, Button, Field, Input, NumberInput, ProgressBar, Select, Spinner } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { ItemResponse, ListResponse } from '@/lib/contracts';
import { useObjectMeta } from '@/features/objects/use-object';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { applyTemplate, toTemplate, uploadImportFile, type ColumnMapping, type ImportJob, type ImportPreview, type Validation } from './import-api';

type Step = 'upload' | 'sheet' | 'map' | 'validate' | 'run' | 'results';
const STEPS: Step[] = ['upload', 'sheet', 'map', 'validate', 'run', 'results'];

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

type Template = { id: string; name: string; mapping: { header: string; target: string | null }[]; options: Record<string, unknown> };

export function ImportWizard({ object }: { object: string }) {
  const t = useTranslations('import');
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
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const templates = useQuery({
    queryKey: ['import-templates', meta.data?.id],
    enabled: !!meta.data?.id && step === 'map',
    queryFn: async () => (await api.get<ListResponse<Template>>('/import-templates', { query: { objectId: meta.data!.id } })).data,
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

  const startRun = () => guard(async () => {
    await configure();
    await api.post(`/imports/${job!.id}/start`);
    setStep('run');
    const poll = () => {
      timer.current = setTimeout(async () => {
        try {
          const j = (await api.get<ItemResponse<ImportJob>>(`/imports/${job!.id}`)).data;
          setJob((o) => ({ ...o, ...j }));
          if (j.status === 'DONE' || j.status === 'FAILED') setStep('results');
          else poll();
        } catch (e) { notify.error(e); }
      }, 800);
    };
    poll();
  });

  const targets = useMemo(() => targetOptions(preview?.fields ?? []), [preview]);
  const mappedCount = mapping.filter((m) => m.target).length;
  const NONE = '__none__';
  const stepIdx = STEPS.indexOf(step);
  const pct = job?.totalRows ? Math.round((job.processedRows / job.totalRows) * 100) : 0;

  return (
    <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-4 overflow-auto p-4">
      <BreadcrumbSlot>
        <Breadcrumb navLabel={t('breadcrumb')} items={[{ label: meta.data?.labelPlural ?? object, href: `/${tenant}/objects/${object}` }, { label: t('import') }]} />
      </BreadcrumbSlot>
      <ol className="flex flex-wrap gap-2 text-sm" aria-label={t('steps')}>
        {STEPS.map((s, i) => (
          <li key={s} aria-current={s === step ? 'step' : undefined} className={`rounded-full px-3 py-1 ${i === stepIdx ? 'bg-primary text-primary-fg' : i < stepIdx ? 'bg-primary-subtle' : 'bg-surface-muted text-fg-muted'}`}>
            {i + 1}. {t(`step.${s}`)}
          </li>
        ))}
      </ol>

      {step === 'upload' && (
        <section className="flex flex-col items-start gap-3">
          <h2 className="text-md font-semibold">{t('uploadTitle')}</h2>
          <p className="text-fg-muted">{t('uploadHint')}</p>
          <label className="flex w-full cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-8 hover:bg-surface-hover">
            <span>{busy ? <Spinner /> : t('chooseFile')}</span>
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
          <div className="flex justify-end"><Button variant="primary" disabled={!preview.header.length} onClick={() => setStep('map')}>{t('next')}</Button></div>
        </section>
      )}

      {step === 'map' && preview && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(templates.data?.length ?? 0) > 0 && (
              <Select aria-label={t('applyTemplate')} placeholder={t('applyTemplate')} onValueChange={(id) => { const tp = templates.data!.find((x) => x.id === id); if (tp) setMapping(applyTemplate(preview.header, tp.mapping)); }} options={templates.data!.map((x) => ({ value: x.id, label: x.name }))} />
            )}
          </div>
          <table className="w-full text-base">
            <caption className="sr-only">{t('mapCaption')}</caption>
            <thead><tr className="text-left text-fg-muted"><th className="p-1">{t('fileColumn')}</th><th className="p-1">{t('sample')}</th><th className="p-1">{t('mapTo')}</th></tr></thead>
            <tbody>
              {preview.header.map((h, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="p-1 font-medium">{h || t('unnamed', { n: i + 1 })}</td>
                  <td className="max-w-48 truncate p-1 text-fg-muted">{String(preview.rows[0]?.cells[i] ?? '')}</td>
                  <td className="p-1">
                    <Select
                      aria-label={t('mapColumn', { column: h })}
                      value={mapping[i]?.target ?? NONE}
                      onValueChange={(v) => setMapping((m) => m.map((x, j) => (j === i ? { ...x, target: v === NONE ? null : v } : x)))}
                      options={[{ value: NONE, label: t('doNotImport') }, ...targets]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center gap-2">
            <Input aria-label={t('templateName')} placeholder={t('templateName')} className="w-56" value={tplName} onChange={(e) => setTplName(e.target.value)} />
            <Button variant="secondary" disabled={!tplName.trim() || !mappedCount} onClick={() => void guard(async () => { await api.post('/import-templates', { objectId: meta.data!.id, name: tplName.trim(), mapping: toTemplate(preview.header, mapping) }); setTplName(''); await templates.refetch(); notify.success(t('templateSaved')); })}>{t('saveTemplate')}</Button>
            <span className="ml-auto text-fg-muted">{t('mappedCount', { count: mappedCount })}</span>
            <Button variant="ghost" onClick={() => setStep('sheet')}>{t('back')}</Button>
            <Button variant="primary" disabled={!mappedCount} onClick={() => setStep('validate')}>{t('next')}</Button>
          </div>
        </section>
      )}

      {step === 'validate' && preview && (
        <section className="flex flex-col gap-3">
          <Field label={t('duplicates')} hint={t('duplicatesHint')}>
            {(id) => <Select id={id} value={dedup} onValueChange={(v) => setDedup(v as typeof dedup)} options={[{ value: 'create', label: t('dedup.create') }, { value: 'skip', label: t('dedup.skip') }, { value: 'update', label: t('dedup.update') }]} />}
          </Field>
          {dedup !== 'create' && (
            <Field label={t('matchOn')} hint={t('matchOnHint')}>
              {(id) => <Select id={id} value={matchOn || undefined} placeholder={t('matchOnPlaceholder')} onValueChange={setMatchOn} options={mapping.filter((m) => m.target).map((m) => ({ value: m.target!, label: targets.find((x) => x.value === m.target)?.label ?? m.target! }))} />}
            </Field>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => void guard(async () => { await configure(); setValidation((await api.post<ItemResponse<Validation>>(`/imports/${job!.id}/validate`)).data); })}>{t('validate')}</Button>
          </div>
          {validation && (
            <div role="status" className="rounded-md border border-border p-3">
              <p>{t('validationSummary', { checked: validation.checked, valid: validation.valid, invalid: validation.invalid })}</p>
              {validation.errors.length > 0 && (
                <ul className="mt-2 max-h-48 overflow-auto text-sm text-danger">
                  {validation.errors.map((e) => <li key={e.rowNumber}>{t('rowError', { row: e.rowNumber })} {e.errors.join('; ')}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setStep('map')}>{t('back')}</Button>
            <Button variant="primary" disabled={busy || (dedup !== 'create' && !matchOn)} onClick={startRun}>{t('startImport')}</Button>
          </div>
        </section>
      )}

      {step === 'run' && job && (
        <section className="flex flex-col gap-3" aria-live="polite">
          <ProgressBar label={t('importing')} value={job.status === 'DONE' ? 100 : pct} />
          <p>{t('progress', { done: job.processedRows, total: job.totalRows ?? '…' })}</p>
        </section>
      )}

      {step === 'results' && job && (
        <section className="flex flex-col gap-3">
          {job.status === 'FAILED' ? <Banner tone="danger" title={t('failed')}>{job.error}</Banner> : <Banner tone="success" title={t('done')}>{t('doneSummary', { created: job.createdRows, updated: job.updatedRows, skipped: job.skippedRows, errors: job.errorRows })}</Banner>}
          <div className="flex gap-2">
            {job.errorRows > 0 && <a href={`/api/v1/imports/${job.id}/rejected`} onClick={(e) => { e.preventDefault(); void downloadRejected(job.id); }}><Button variant="secondary">{t('downloadRejected', { count: job.errorRows })}</Button></a>}
            <Button variant="primary" onClick={() => router.push(`/${tenant}/objects/${object}`)}>{t('viewRecords')}</Button>
          </div>
        </section>
      )}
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
