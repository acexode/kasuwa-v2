'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Field, Input, Select } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { post, useAct } from '@/features/telephony/hooks';

export type Board = { id: string; name: string; source: string; campaign: string | null; slaSeconds: number };

/** The full-screen TV boards behind the wallboard's "Open TV view": list, open, create and delete. */
export function TvBoardsSheet({ boards, onOpen }: { boards: Board[]; onOpen: (id: string) => void }) {
  const t = useTranslations('callCentre.wallboard.manage');
  const [f, setF] = useState({ name: '', source: 'computed', campaign: '', sla: '20' });
  const create = useAct(() => post('/wallboards', { name: f.name, source: f.source, campaign: f.campaign || null, slaSeconds: Number(f.sla) || 20 }), { success: t('created'), onDone: () => setF({ ...f, name: '' }) });
  const del = useAct((id: string) => api.delete(`/wallboards/${id}`), { success: t('deleted') });
  return (
    <div className="flex flex-col gap-5 p-6">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {boards.map((b) => (
          <li key={b.id} className="flex items-center gap-2 rounded-[12px] p-3 shadow-[0_0_0_1px_var(--k-ring)]">
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{b.name}</span>
            <span className="text-[12px] text-slate">{b.campaign ?? b.source}</span>
            <Button size="sm" variant="secondary" onClick={() => onOpen(b.id)}>{t('open')}</Button>
            <Button size="sm" variant="danger" loading={del.isPending} onClick={() => del.mutate(b.id)}>{t('delete')}</Button>
          </li>
        ))}
        {boards.length === 0 && <li className="text-[14px] text-slate">{t('empty')}</li>}
      </ul>
      <div className="grid gap-3">
        <Field label={t('name')}>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('source')}>
          {(id) => <Select id={id} value={f.source} onValueChange={(v) => setF({ ...f, source: v })} options={[{ value: 'computed', label: t('sourceComputed') }, { value: 'dialler', label: t('sourceDialler') }]} />}
        </Field>
        <Field label={t('campaign')}>{(id) => <Input id={id} value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} />}</Field>
        <Field label={t('sla')}>{(id) => <Input id={id} type="number" min={1} value={f.sla} onChange={(e) => setF({ ...f, sla: e.target.value })} />}</Field>
        <div><Button variant="primary" disabled={!f.name} loading={create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>
      </div>
    </div>
  );
}
