'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, Field, Input, Select, Skeleton } from '@kasuwa/ui';
import { API_BASE, ApiError, api, getAccessToken, getTenant, refreshAccessToken } from '@/lib/api';
import { notify } from '@/shell/notify';
import { BreadcrumbSlot } from '@/shell/page-chrome';

const KINDS = ['unsubscribed', 'hard_bounce', 'spam_complaint', 'crm_opt_out', 'mailing_list', 'soft_bounce'] as const;
type Result = { fileName: string; kind: string; totalRows: number; validEmails: number; newlySuppressed: number; alreadySuppressed: number; consentWithdrawn: number; listMembersAdded: number; warnings: string[] };
type HistoryRow = { id: string; kind: string; fileName: string; totalRows: number; newlySuppressed: number; createdAt: string };

async function uploadSuppression(kind: string, listName: string, file: File): Promise<Result> {
  const send = () => {
    const body = new FormData();
    body.set('kind', kind);
    if (listName) body.set('listName', listName);
    body.set('file', file);
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const tenant = getTenant();
    if (tenant) headers['X-Kasuwa-Tenant'] = tenant;
    return fetch(`${API_BASE}/import-suppression`, { method: 'POST', headers, body, credentials: 'same-origin' });
  };
  let res = await send();
  if (res.status === 401 && (await refreshAccessToken())) res = await send();
  if (!res.ok) {
    const p = (await res.json().catch(() => ({}))) as { title?: string; detail?: string };
    throw new ApiError({ title: p.title ?? 'Import failed', status: res.status, detail: p.detail });
  }
  return ((await res.json()) as { data: Result }).data;
}

export function MigrationPage() {
  const t = useTranslations('migration');
  const qc = useQueryClient();
  const [kind, setKind] = useState<string>('unsubscribed');
  const [listName, setListName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const history = useQuery({ queryKey: ['import-suppression-history'], queryFn: async () => (await api.get<{ data: HistoryRow[] }>('/import-suppression/history')).data });

  const run = async () => {
    if (!file) return;
    setBusy(true);
    try {
      setResult(await uploadSuppression(kind, listName.trim(), file));
      await qc.invalidateQueries({ queryKey: ['import-suppression-history'] });
    } catch (e) { notify.error(e); } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('nav')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="m-0 text-sm text-fg-muted">{t('lead')}</p>
      <Banner tone="info">{t('unverifiedNote')}</Banner>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('step1')}</h2>
        <Field label={t('kind')}>{(id) => <Select id={id} value={kind} onValueChange={setKind} options={KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))} />}</Field>
        {kind === 'mailing_list' && <Field label={t('listName')} hint={t('listNameHint')}>{(id) => <Input id={id} value={listName} onChange={(e) => setListName(e.target.value)} />}</Field>}
        <Field label={t('file')}>{(id) => (
          <label htmlFor={id} className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-card border-2 border-dashed border-ring-control px-4 py-3 text-[14px] hover:bg-surface-hover">
            <span className="truncate">{file ? file.name : t('chooseFile')}</span>
            <span className="text-[13px] text-slate">{t('fileTypes')}</span>
            <input id={id} type="file" accept=".csv,.tsv,.txt,.xlsx" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        )}</Field>
        <div><Button variant="primary" disabled={busy || !file || (kind === 'mailing_list' && !listName.trim())} onClick={() => void run()}>{busy ? t('uploading') : t('upload')}</Button></div>
        {result && (
          <Banner tone="success" title={t('result', { file: result.fileName })}>
            {t('resultSummary', { valid: result.validEmails, total: result.totalRows, added: result.newlySuppressed, already: result.alreadySuppressed, consent: result.consentWithdrawn })}
            {result.listMembersAdded > 0 && ` ${t('listSummary', { n: result.listMembersAdded })}`}
            {result.warnings.length > 0 && <ul className="m-0 mt-1 list-disc pl-5">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          </Banner>
        )}
      </Card>
      <Card className="flex flex-col gap-2">
        <h2 className="text-md font-semibold">{t('history')}</h2>
        {history.isLoading ? <Skeleton className="h-16" /> : !history.data?.length ? <p className="m-0 text-sm text-fg-muted">{t('noHistory')}</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-fg-muted"><th className="p-1">{t('colFile')}</th><th className="p-1">{t('colKind')}</th><th className="p-1 text-right">{t('colRows')}</th><th className="p-1 text-right">{t('colAdded')}</th></tr></thead>
            <tbody>{history.data.map((h) => <tr key={h.id} className="border-t border-border"><td className="p-1">{h.fileName}</td><td className="p-1">{t(`kinds.${h.kind}`)}</td><td className="p-1 text-right tabular-nums">{h.totalRows}</td><td className="p-1 text-right tabular-nums">{h.newlySuppressed}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      <Card><h2 className="text-md font-semibold">{t('step2')}</h2><p className="m-0 text-sm text-fg-muted">{t('step2Hint')}</p></Card>
    </div>
  );
}
