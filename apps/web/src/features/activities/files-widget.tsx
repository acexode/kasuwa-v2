'use client';

import { LayoutGrid } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Banner, Button, cn, Dialog, IconButton, ProgressBar, Skeleton, AttachIcon, DownloadIcon, FileTextIcon, ListIcon, TrashIcon, UploadIcon, ViewedIcon } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { ActivityEmpty } from './activity-empty';
import { fileDownloadUrl, useDeleteFile, useFiles, type StoredFile, type Target } from './api';
import { uploadFile, UploadError } from './upload';
import { LoadError } from '@/shell/load-error';

export const formatBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

/** What the previewer can show inline. Everything else offers a download. */
export function previewKind(mime: string): 'image' | 'pdf' | 'audio' | 'video' | 'text' | null {
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime === 'text/plain' || mime === 'text/csv' || mime === 'text/markdown') return 'text';
  return null;
}

/** Short type label for a file row: the extension, or one derived from the MIME type. */
export function fileTag(name: string, mime: string): string {
  const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase() : '';
  if (ext && ext.length <= 4) return ext;
  return (mime.split('/')[1] ?? 'FILE').slice(0, 4).toUpperCase();
}

type Pending = { key: string; name: string; received: number; total: number; error?: string; sessionId?: string; file: File };

function Preview({ file, onClose }: { file: StoredFile; onClose: () => void }) {
  const t = useTranslations('recordPage.files');
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(false);
  if (!started.current) {
    started.current = true;
    fileDownloadUrl(file.id).then(setUrl, (e: Error) => setErr(e.message));
  }
  const kind = previewKind(file.mimeType);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={file.name} size="lg" closeLabel={t('close')}>
      {err && <Banner tone="danger">{err}</Banner>}
      {!url && !err && <Skeleton className="h-48 w-full" />}
      {url && kind === 'image' && <img src={url} alt={file.name} className="mx-auto max-h-[70vh] object-contain" />}
      {url && kind === 'pdf' && <iframe src={url} title={file.name} className="h-[70vh] w-full" />}
      {url && kind === 'audio' && <audio controls src={url} className="w-full" />}
      {url && kind === 'video' && <video controls src={url} className="max-h-[70vh] w-full" />}
      {url && kind === 'text' && <iframe src={url} title={file.name} className="h-[60vh] w-full bg-white" sandbox="" />}
      {url && !kind && <p className="text-sm text-fg-muted">{t('noPreview')}</p>}
      {url && <a href={url} download={file.name} className="mt-3 inline-block text-sm text-primary-fg hover:underline">{t('download')}</a>}
    </Dialog>
  );
}

/** FILES widget: upload (chunked, resumable) with progress, list or grid, preview, download, delete, drag-over drop zone. */
export function FilesWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.files');
  const tw = useTranslations('recordPage.ws');
  const fmt = useFormat();
  const target: Target = { object, id: recordId };
  const files = useFiles(target);
  const del = useDeleteFile(target);
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [preview, setPreview] = useState<StoredFile | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [layout, setLayout] = useState<'list' | 'grid'>('list');

  const run = async (p: Pending) => {
    const patch = (x: Partial<Pending>) => setPending((l) => l.map((i) => (i.key === p.key ? { ...i, ...x } : i)));
    patch({ error: undefined });
    try {
      await uploadFile(p.file, { target, resumeSessionId: p.sessionId, onProgress: (received, total) => patch({ received, total }) });
      setPending((l) => l.filter((i) => i.key !== p.key));
      await Promise.all([qc.invalidateQueries({ queryKey: qk(getTenant(), 'activities', 'files', object, recordId) }), qc.invalidateQueries({ queryKey: qk(getTenant(), 'timeline', object, recordId) })]);
    } catch (e) {
      const sessionId = e instanceof UploadError ? e.sessionId : undefined;
      patch({ error: (e as Error).message, sessionId: sessionId ?? p.sessionId });
    }
  };

  const add = (list: FileList | null) => {
    for (const file of Array.from(list ?? [])) {
      const p: Pending = { key: `${file.name}-${Date.now()}-${Math.random()}`, name: file.name, received: 0, total: file.size, file };
      setPending((l) => [...l, p]);
      void run(p);
    }
  };

  if (editing) return <p className="text-sm text-fg-muted">{t('title')}</p>;
  const total = (files.data ?? []).reduce((n, f) => n + f.size, 0);
  const download = (f: StoredFile) => void fileDownloadUrl(f.id).then((u) => window.open(u, '_blank', 'noopener'), (e) => notify.error(e));
  const actions = (f: StoredFile) => (
    <span className="flex shrink-0 gap-0.5 opacity-0 focus-within:opacity-100 group-hover/file:opacity-100">
      <IconButton size="sm" variant="ghost" label={t('preview', { name: f.name })} icon={<ViewedIcon size={12} />} onClick={() => setPreview(f)} />
      <IconButton size="sm" variant="ghost" label={t('downloadFile', { name: f.name })} icon={<DownloadIcon size={12} />} onClick={() => download(f)} />
      <IconButton size="sm" variant="ghost" label={t('delete', { name: f.name })} icon={<TrashIcon size={12} />} onClick={() => del.mutate(f.id, { onError: (e) => notify.error(e) })} />
    </span>
  );
  return (
    <div
      className="relative flex min-h-40 flex-col gap-3"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); add(e.dataTransfer.files); }}
    >
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm text-slate">{tw('fileSummary', { count: files.data?.length ?? 0, size: formatBytes(total) })}</span>
        <div role="group" aria-label={tw('filesLayout')} className="flex gap-0.5 rounded-chip bg-seg-track p-0.5">
          {(['list', 'grid'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={layout === l} aria-label={tw(`layout.${l}`)} onClick={() => setLayout(l)} className={cn('grid size-6 place-items-center rounded-chip', layout === l ? 'bg-surface text-ink shadow-sm' : 'text-slate hover:text-ink')}>
              {l === 'list' ? <ListIcon size={13} aria-hidden /> : <LayoutGrid size={13} aria-hidden />}
            </button>
          ))}
        </div>
        <Button size="sm" variant="secondary" leftIcon={<UploadIcon size={14} />} onClick={() => input.current?.click()}>{t('upload')}</Button>
        <input ref={input} type="file" multiple className="hidden" aria-label={t('chooseFiles')} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>

      {pending.map((p) => (
        <div key={p.key} className="flex flex-col gap-1 rounded-card bg-surface-sunken p-3" data-testid="pending-upload">
          <div className="flex items-center gap-2 text-sm"><span className="flex-1 truncate">{p.name}</span><span className="text-xs text-slate">{formatBytes(p.received)} / {formatBytes(p.total)}</span></div>
          <ProgressBar value={p.received} max={p.total || 1} label={t('progress', { name: p.name })} />
          {p.error && (
            <Banner tone="danger" action={<div className="flex gap-1"><Button size="sm" onClick={() => void run(p)}>{t('retry')}</Button><Button size="sm" variant="ghost" onClick={() => setPending((l) => l.filter((i) => i.key !== p.key))}>{t('dismiss')}</Button></div>}>{p.error}</Banner>
          )}
        </div>
      ))}

      {files.error && <LoadError error={files.error} onRetry={() => void files.refetch()} />}
      {!files.data && !files.error && <Skeleton className="h-16 w-full" />}
      {files.data && files.data.length === 0 && pending.length === 0 && (
        <ActivityEmpty icon={AttachIcon} title={t('empty')} hint={tw('empty.files.hint')} action={tw('empty.files.action')} onAction={() => input.current?.click()} />
      )}
      <ul className={layout === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3' : 'flex flex-col'}>
        {files.data?.map((f) => layout === 'grid' ? (
          <li key={f.id} className="group/file flex flex-col gap-2 rounded-card bg-surface p-3 shadow-[inset_0_0_0_1px_var(--k-ring)]">
            <span className="grid h-16 place-items-center rounded-chip bg-surface-sunken text-slate"><FileTextIcon size={20} aria-hidden /><span className="sr-only">{fileTag(f.name, f.mimeType)}</span></span>
            <span className="truncate text-sm font-medium text-ink">{f.name}</span>
            <span className="flex items-center text-xs text-slate"><span className="flex-1">{formatBytes(f.size)}</span>{actions(f)}</span>
          </li>
        ) : (
          <li key={f.id} className="group/file flex items-center gap-3 border-b border-divider px-1 py-2.5 last:border-b-0">
            <span className="grid h-8 w-10 shrink-0 place-items-center rounded-chip bg-surface-sunken text-[10px] font-semibold tracking-wide text-slate shadow-[inset_0_0_0_1px_var(--k-ring-control)]">{fileTag(f.name, f.mimeType)}</span>
            <button type="button" className="min-w-0 flex-1 truncate text-left text-base font-medium text-ink hover:underline" onClick={() => setPreview(f)}>{f.name}</button>
            <span className="text-xs tabular-nums text-slate">{formatBytes(f.size)}</span>
            <time className="w-20 text-right text-xs text-slate" dateTime={f.createdAt}>{fmt.date(f.createdAt)}</time>
            {actions(f)}
          </li>
        ))}
      </ul>
      {dragOver && (
        <div role="region" aria-label={tw('dropRegion')} className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed border-jade bg-jade-tint/90 text-center">
          <UploadIcon size={22} aria-hidden className="text-jade-text" />
          <span className="text-base font-semibold text-ink">{tw('dropTitle')}</span>
          <span className="text-sm text-slate">{tw('dropHint')}</span>
        </div>
      )}
      {preview && <Preview file={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
