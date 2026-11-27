'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Dialog, Input, Skeleton, Tag } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useFormat } from '@/lib/preferences';
import { BreadcrumbSlot, PageActions } from '@/shell/page-chrome';
import { CallDetail } from './call-detail';
import { ClickToCallButton } from './click-to-call';
import { SoftphoneLauncher } from './softphone';
import type { CallRecord } from './types';

const dur = (s: number | null) => (s === null ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

export function CallsPage() {
  const t = useTranslations('telephony');
  const f = useFormat();
  const [open, setOpen] = useState<CallRecord | null>(null);
  const [dial, setDial] = useState('');
  const calls = useQuery({
    queryKey: qk(getTenant(), 'cc', 'calls'),
    queryFn: async () => (await api.get<{ data: CallRecord[] }>('/records/call', { query: { sort: 'startedAt:desc', limit: 50 } })).data,
  });
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('calls.title')}</span></BreadcrumbSlot>
      <PageActions><SoftphoneLauncher /></PageActions>
      <h1 className="text-xl font-semibold">{t('calls.title')}</h1>
      <Card className="flex items-end gap-2">
        <Input aria-label={t('dial.number')} placeholder={t('dial.number')} value={dial} onChange={(e) => setDial(e.target.value)} />
        {dial.trim().length >= 3 && <ClickToCallButton target={{ to: dial.trim() }} label={t('dial.call')} onPlaced={() => { setDial(''); void calls.refetch(); }} />}
      </Card>
      {calls.isLoading ? <Skeleton className="h-40" /> : (
        <table className="w-full text-left text-sm">
          <thead className="text-fg-muted">
            <tr>{['when', 'direction', 'from', 'to', 'status', 'duration', 'disposition'].map((c) => <th key={c} className="px-2 py-1 font-medium">{t(`calls.col.${c}`)}</th>)}</tr>
          </thead>
          <tbody>
            {(calls.data ?? []).map((c) => (
              <tr key={c.id} className="border-t border-border hover:bg-surface-hover">
                <td className="px-2 py-1"><Button size="sm" variant="ghost" onClick={() => setOpen(c)}>{c.startedAt ? f.dateTime(c.startedAt) : t('calls.open')}</Button></td>
                <td className="px-2 py-1"><Tag color={c.direction === 'INBOUND' ? 'blue' : 'purple'}>{t(`direction.${c.direction}`)}</Tag></td>
                <td className="px-2 py-1">{c.fromNumber ?? '—'}</td>
                <td className="px-2 py-1">{c.toNumber ?? '—'}</td>
                <td className="px-2 py-1">{t(`status.${c.status}`)}</td>
                <td className="px-2 py-1">{dur(c.durationSeconds)}</td>
                <td className="px-2 py-1">{c.dispositionLabel ?? '—'}</td>
              </tr>
            ))}
            {!calls.data?.length && <tr><td colSpan={7} className="px-2 py-6 text-center text-fg-muted">{t('calls.empty')}</td></tr>}
          </tbody>
        </table>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={t('calls.detail')} size="lg">
        {open && <CallDetail call={open} onChanged={() => void calls.refetch()} />}
      </Dialog>
    </div>
  );
}
