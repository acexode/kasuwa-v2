'use client';

import { Download, Eye, FileText, Trash2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Banner, Button, Dialog, EmptyState, IconButton, ProgressBar, Skeleton } from '@kasuwa/ui';
import type { WidgetProps } from '@/features/layouts/types';
import { getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { notify } from '@/shell/notify';
import { fileDownloadUrl, useDeleteFile, useFiles, type StoredFile, type Target } from './api';
import { uploadFile, UploadError } from './upload';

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

/** FILES widget: upload (chunked, resumable) with progress, list, preview, download, delete. */
export function FilesWidget({ object, recordId, editing }: WidgetProps) {
  const t = useTranslations('recordPage.files');
  const target: Target = { object, id: recordId };
  const files = useFiles(target);
  const del = useDeleteFile(target);
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [preview, setPreview] = useState<StoredFile | null>(null);
  const [dragOver, setDragOver] = useState(false);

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
  return (
    <div
      className="flex flex-col gap-3"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); add(e.dataTransfer.files); }}
    >
      <div className={dragOver ? 'flex items-center gap-3 rounded border-2 border-dashed border-primary p-3' : 'flex items-center gap-3 rounded border-2 border-dashed border-border p-3'}>
        <Upload size={16} aria-hidden />
        <span className="flex-1 text-sm text-fg-muted">{t('dropHint')}</span>
        <Button size="sm" onClick={() => input.current?.click()}>{t('upload')}</Button>
        <input ref={input} type="file" multiple className="hidden" aria-label={t('chooseFiles')} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>

      {pending.map((p) => (
        <div key={p.key} className="flex flex-col gap-1" data-testid="pending-upload">
          <div className="flex items-center gap-2 text-sm"><span className="flex-1 truncate">{p.name}</span><span className="text-xs text-fg-muted">{formatBytes(p.received)} / {formatBytes(p.total)}</span></div>
          <ProgressBar value={p.received} max={p.total || 1} label={t('progress', { name: p.name })} />
          {p.error && (
            <Banner tone="danger" action={<div className="flex gap-1"><Button size="sm" onClick={() => void run(p)}>{t('retry')}</Button><Button size="sm" variant="ghost" onClick={() => setPending((l) => l.filter((i) => i.key !== p.key))}>{t('dismiss')}</Button></div>}>{p.error}</Banner>
          )}
        </div>
      ))}

      {files.error && <Banner tone="danger">{files.error.message}</Banner>}
      {!files.data && !files.error && <Skeleton className="h-16 w-full" />}
      {files.data && files.data.length === 0 && pending.length === 0 && <EmptyState title={t('empty')} />}
      <ul className="flex flex-col gap-1">
        {files.data?.map((f) => (
          <li key={f.id} className="flex items-center gap-2 rounded border border-border px-2 py-1.5">
            <FileText size={16} aria-hidden className="text-fg-muted" />
            <span className="flex-1 truncate text-sm">{f.name}</span>
            <span className="text-xs text-fg-subtle">{formatBytes(f.size)}</span>
            <IconButton size="sm" variant="ghost" label={t('preview', { name: f.name })} icon={<Eye size={12} />} onClick={() => setPreview(f)} />
            <IconButton size="sm" variant="ghost" label={t('downloadFile', { name: f.name })} icon={<Download size={12} />} onClick={() => void fileDownloadUrl(f.id).then((u) => window.open(u, '_blank', 'noopener'), (e) => notify.error(e))} />
            <IconButton size="sm" variant="ghost" label={t('delete', { name: f.name })} icon={<Trash2 size={12} />} onClick={() => del.mutate(f.id, { onError: (e) => notify.error(e) })} />
          </li>
        ))}
      </ul>
      {preview && <Preview file={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
