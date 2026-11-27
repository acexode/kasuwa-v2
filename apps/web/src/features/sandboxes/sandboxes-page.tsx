'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { Banner, Button, Card, Checkbox, EmptyState, Field, Input, Skeleton, Tag, DownloadIcon, UploadIcon } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useConfirm } from '@/shell/confirm';
import { notify } from '@/shell/notify';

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

export function DiffList({ diff }: { diff: Diff }) {
  const t = useTranslations('sandboxes');
  if (diff.isEmpty) return <p className="text-sm text-fg-muted">{t('noChanges')}</p>;
  return (
    <ul className="flex max-h-72 flex-col gap-1 overflow-auto text-sm" aria-label={t('changes')}>
      {diff.changes.map((c) => (
        <li key={`${c.collection}:${c.key}`} className="flex items-center gap-2">
          <Tag color={OP_COLOR[c.op]}>{t(`op.${c.op}`)}</Tag>
          <span className="text-fg-muted">{c.collection}</span>
          <span className="min-w-0 flex-1 truncate">{c.key}</span>
          {c.note && <span className="text-xs text-fg-muted">{t('notApplied')}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Settings page: export this workspace's configuration, import one as a sandbox, preview the diff, deploy. */
export function SandboxesPage() {
  const t = useTranslations('sandboxes');
  const qc = useQueryClient();
  const confirm = useConfirm();
  const tenant = getTenant();
  const file = useRef<HTMLInputElement>(null);
  const [sample, setSample] = useState(false);
  const [name, setName] = useState('');
  const [result, setResult] = useState<DeployResult | null>(null);
  const list = useQuery({ queryKey: qk(tenant, 'sandboxes'), queryFn: async () => (await api.get<{ data: Sandbox[] }>('/sandboxes')).data });
  const refresh = () => void qc.invalidateQueries({ queryKey: qk(tenant, 'sandboxes') });

  const exportIt = useMutation({
    mutationFn: async () => (await api.get<{ data: unknown }>('/sandboxes/export', { query: sample ? { sampleObjects: 'company,person', sampleLimit: 25 } : {} })).data,
    onSuccess: (m) => downloadJson(`${tenant ?? 'workspace'}-config.json`, m),
    onError: (e) => notify.error(e, t('failed')),
  });
  const importIt = useMutation({
    mutationFn: async (f: File) => api.post('/sandboxes', { name: name.trim() || f.name.replace(/\.json$/i, ''), manifest: JSON.parse(await f.text()) as unknown }),
    onSuccess: () => { setName(''); refresh(); notify.success(t('imported')); },
    onError: (e) => notify.error(e instanceof SyntaxError ? t('notJson') : e, t('failed')),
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

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-base text-fg-muted">{t('intro')}</p>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('exportTitle')}</h2>
        <Checkbox checked={sample} onCheckedChange={(v) => setSample(v === true)} label={t('withSample')} />
        <Button variant="primary" leftIcon={<DownloadIcon size={14} />} loading={exportIt.isPending} onClick={() => exportIt.mutate()}>{t('export')}</Button>
      </Card>
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('importTitle')}</h2>
        <Field label={t('name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label={t('chooseFile')} onChange={(e) => { const f = e.target.files?.[0]; if (f) importIt.mutate(f); e.target.value = ''; }} />
        <Button leftIcon={<UploadIcon size={14} />} loading={importIt.isPending} onClick={() => file.current?.click()}>{t('import')}</Button>
      </Card>
      {result && (
        <Banner tone="success" title={t('deployed', { count: result.applied.length })}>
          {result.sampleRecords > 0 && <p>{t('sampleCopied', { count: result.sampleRecords })}</p>}
          {result.skipped.length > 0 && <p className="text-sm text-fg-muted">{t('skipped', { count: result.skipped.length })}</p>}
        </Banner>
      )}
      {list.isPending ? <Skeleton className="h-24" /> : !list.data?.length ? <EmptyState title={t('empty')} /> : list.data.map((s) => (
        <Card key={s.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <strong className="min-w-0 flex-1 truncate">{s.name}</strong>
            {s.maskedSample && <Tag color="blue">{t('masked')}</Tag>}
            <Tag color={s.status === 'DEPLOYED' ? 'green' : 'gray'}>{t(`status.${s.status}`)}</Tag>
          </div>
          {s.diff && <DiffList diff={s.diff} />}
          <div className="flex gap-2">
            <Button size="sm" loading={preview.isPending && preview.variables === s.id} onClick={() => preview.mutate(s.id)}>{t('refreshPreview')}</Button>
            <Button size="sm" variant="primary" leftIcon={<Rocket size={14} />} loading={deploy.isPending} onClick={() => deploy.mutate(s)}>{t('deploy')}</Button>
          </div>
        </Card>
      ))}
    </main>
  );
}
