'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Dialog, ProgressBar, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import type { Filter, ItemResponse } from '@/lib/contracts';
import { notify } from '@/shell/notify';
import type { SortSpec } from './model';

type ExportJob = { id: string; status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED'; processed: number; total: number | null; error: string | null };

export type ExportDialogProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  object: string;
  viewId?: string;
  filter?: Filter;
  sort?: SortSpec[];
  columns?: string[];
  ids?: string[];
};

/** Starts an async export, polls its progress and offers the signed download link when done. */
export function ExportDialog({ open, onOpenChange, object, viewId, filter, sort, columns, ids }: ExportDialogProps) {
  const t = useTranslations('import');
  const [format, setFormat] = useState<'CSV' | 'XLSX'>('CSV');
  const [job, setJob] = useState<ExportJob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) { setJob(null); setUrl(null); clearTimeout(timer.current); }
  }, [open]);

  const poll = (id: string) => {
    timer.current = setTimeout(async () => {
      try {
        const j = (await api.get<ItemResponse<ExportJob>>(`/exports/${id}`)).data;
        setJob(j);
        if (j.status === 'DONE') setUrl((await api.get<ItemResponse<{ url: string }>>(`/exports/${id}/download-url`)).data.url);
        else if (j.status !== 'FAILED') poll(id);
      } catch (e) { notify.error(e); }
    }, 700);
  };

  const start = async () => {
    try {
      const j = (await api.post<ItemResponse<ExportJob>>('/exports', { object, format, viewId, filter, sort, columns, ids })).data;
      setJob(j);
      poll(j.id);
    } catch (e) { notify.error(e); }
  };

  const running = job && (job.status === 'QUEUED' || job.status === 'RUNNING');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('exportTitle')}
      description={ids?.length ? t('exportSelected', { count: ids.length }) : t('exportView')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('close')}</Button>
          {url ? (
            <a href={url} download><Button variant="primary">{t('download')}</Button></a>
          ) : (
            <Button variant="primary" disabled={!!running} onClick={start}>{t('startExport')}</Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Select aria-label={t('format')} value={format} onValueChange={(v) => setFormat(v as 'CSV' | 'XLSX')} options={[{ value: 'CSV', label: 'CSV' }, { value: 'XLSX', label: 'Excel (.xlsx)' }]} disabled={!!job} />
        {job && job.status !== 'FAILED' && <ProgressBar label={t('exportProgress')} value={job.status === 'DONE' ? 100 : job.total ? Math.round((job.processed / job.total) * 100) : 5} />}
        {job?.status === 'FAILED' && <Banner tone="danger" title={t('exportFailed')}>{job.error}</Banner>}
        {job?.status === 'DONE' && <p role="status">{t('exportDone', { count: job.processed })}</p>}
      </div>
    </Dialog>
  );
}
