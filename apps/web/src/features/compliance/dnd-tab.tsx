'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Banner, Button, Card, EmptyState, Field, Input, Tag, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { useDo, usePaged } from './hooks';

type Entry = { id: string; e164: string; source: string; reason: string | null; createdAt: string };
type ImportResult = { total: number; added: number; updated: number; invalid: { line: number; value: string }[] };

/** Tenant DND list, manual add, and NCC registry CSV upload. */
export function DndTab() {
  const t = useTranslations('compliance');
  const confirm = useConfirm();
  const [search, setSearch] = useState('');
  const [numbers, setNumbers] = useState('');
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const list = usePaged<Entry>(`/consent/dnd?limit=100${search ? `&search=${encodeURIComponent(search)}` : ''}`);
  const add = useDo((nums: string[]) => api.post<{ data: ImportResult }>('/consent/dnd', { numbers: nums, source: 'TENANT' }), { onDone: (r) => { setResult(r.data); setNumbers(''); } });
  const upload = useDo((text: string) => api.post<{ data: ImportResult }>('/consent/dnd/import', { csv: text, source: 'NCC' }), { onDone: (r) => { setResult(r.data); setCsv(''); } });
  const remove = useDo((id: string) => api.delete(`/consent/dnd/${id}`));
  const sync = useDo(() => api.post('/consent/dnd/sync-registry'), { success: t('synced') });

  const onFile = async (f: File | undefined) => { if (f) setCsv(await f.text()); };
  const lines = numbers.split(/[\n,;]+/).map((n) => n.trim()).filter(Boolean);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <h3 className="font-medium">{t('dndAdd')}</h3>
          <Field label={t('dndNumbers')} hint={t('dndNumbersHint')}>{(id) => <Textarea id={id} rows={3} value={numbers} onChange={(e) => setNumbers(e.target.value)} />}</Field>
          <div><Button variant="primary" disabled={!lines.length} loading={add.isPending} onClick={() => add.mutate(lines)}>{t('dndAddButton')}</Button></div>
        </Card>
        <Card className="flex flex-col gap-2">
          <h3 className="font-medium">{t('dndImport')}</h3>
          <Field label={t('dndCsv')} hint={t('dndCsvHint')}>{(id) => <Input id={id} type="file" accept=".csv,text/csv,text/plain" onChange={(e) => void onFile(e.target.files?.[0])} />}</Field>
          <div className="flex gap-2">
            <Button variant="primary" disabled={!csv} loading={upload.isPending} onClick={() => upload.mutate(csv)}>{t('dndImportButton')}</Button>
            <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('dndSync')}</Button>
          </div>
        </Card>
      </div>
      {result ? (
        <Banner tone={result.invalid.length ? 'warning' : 'success'} title={t('dndResult', { added: result.added, updated: result.updated, invalid: result.invalid.length })}>
          {result.invalid.slice(0, 5).map((i) => `${t('line')} ${i.line}: ${i.value}`).join(' · ')}
        </Banner>
      ) : null}
      <Field label={t('search')}>{(id) => <Input id={id} value={search} onChange={(e) => setSearch(e.target.value)} />}</Field>
      <Card className="divide-y divide-border p-0">
        {list.data?.data.length === 0 ? <EmptyState title={t('dndEmpty')} /> : null}
        {list.data?.data.map((e) => (
          <div key={e.id} className="flex items-center gap-3 px-4 py-2">
            <span className="font-mono">{e.e164}</span>
            <Tag color={e.source === 'NCC' ? 'blue' : 'gray'}>{t(`dndSource.${e.source}`)}</Tag>
            <span className="text-sm text-fg-muted">{e.reason}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={async () => { if (await confirm({ title: t('dndRemoveTitle', { number: e.e164 }), confirmLabel: t('remove'), danger: true })) remove.mutate(e.id); }}>{t('remove')}</Button>
          </div>
        ))}
      </Card>
      {list.data ? <p className="text-sm text-fg-muted">{t('dndTotal', { count: list.data.totalCount })}</p> : null}
    </div>
  );
}
