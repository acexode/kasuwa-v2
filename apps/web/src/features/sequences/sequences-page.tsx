'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AddTaskIcon, Button, Field, Input, PlusIcon, Sheet, Skeleton } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav } from '@/features/marketing/marketing-nav';
import { useMk, useMkAction } from '@/features/marketing/hooks';
import { KindTile } from '@/features/marketing/mkt-b-ui';
import { BodyRow, FilterChip, HeadRow, Initials, Pill, RelayHeader, RelayPage, SearchBox, StatCards, Surface, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';

export { MySequenceTasksPage } from './my-tasks-page';

type Row = { id: string; name: string; status: string; owner: string; kinds: string[]; active: number; enrolled: number; replyRate: number | null; meetings: number; dueToday: number };
type Overview = { sequences: Row[]; totals: { people: number; activeSequences: number; replyRate: number | null; replyDelta: number | null; meetings: number; dueToday: number; calls: number; manual: number; myDue: number } };

const COLS = 'minmax(0,1.5fr) 160px 220px 96px 96px 112px 104px 112px';
const TONE: Record<string, PillTone> = { active: 'jade', paused: 'champagne', draft: 'neutral', archived: 'neutral' };

export function SequencesPage() {
  const t = useTranslations('mktB.seq');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const q = useMk<Overview>('/marketing/sequences/overview');
  const [search, setSearch] = useState('');
  const [owner, setOwner] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const rows = q.data?.sequences ?? [];
  const tot = q.data?.totals;
  const owners = [...new Set(rows.map((r) => r.owner).filter(Boolean))];
  const shown = rows.filter((r) => (!search || r.name.toLowerCase().includes(search.toLowerCase())) && (!owner || r.owner === owner) && (!status || r.status === status));
  const create = useMkAction(async () => (await api.post<{ data: { id: string } }>('/records/sequence', { name: name.trim(), steps: [{ kind: 'email', delayDays: 0, subject: '', body: '' }], settings: {} })).data, {
    onDone: (s) => { setCreating(false); setName(''); router.push(`/${tenant}/marketing/sequences/${s.id}`); },
  });
  const delta = tot?.replyDelta;

  return (
    <RelayPage>
      <MarketingNav current="sequences" />
      <RelayHeader
        title={t('title')}
        count={q.data ? f.number(rows.length) : undefined}
        subtitle={t('subtitle')}
        actions={
          <>
            <Link href={`/${tenant}/marketing/sequences/tasks`} className={`${relBtn} no-underline`}><AddTaskIcon size={16} aria-hidden />{tot?.myDue ? t('myTasks', { count: tot.myDue }) : t('myTasksNone')}</Link>
            <button type="button" className={relPrimary} onClick={() => setCreating(true)}><PlusIcon size={16} aria-hidden />{t('new')}</button>
          </>
        }
      />
      <StatCards
        items={[
          { key: 'people', label: t('stat.people'), value: tot ? f.number(tot.people) : '—', sub: tot ? t('stat.peopleSub', { count: tot.activeSequences }) : '' },
          { key: 'reply', label: t('stat.reply'), value: tot?.replyRate != null ? `${tot.replyRate}%` : '—', sub: delta == null ? t('stat.replyNone') : delta > 0 ? t('stat.replyUp', { n: delta }) : delta < 0 ? t('stat.replyDown', { n: -delta }) : t('stat.replyFlat') },
          { key: 'meetings', label: t('stat.meetings'), value: tot ? f.number(tot.meetings) : '—', sub: t('stat.meetingsSub') },
          { key: 'due', label: t('stat.due'), value: tot ? f.number(tot.dueToday) : '—', sub: tot ? (tot.dueToday ? t('stat.dueSub', { calls: tot.calls, manual: tot.manual }) : t('stat.dueNone')) : '', attention: !!tot?.dueToday },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t('search')} />
        <FilterChip label={t('filter.owner')} value={owner} onChange={setOwner} idle={t('filter.ownerAny')} anyLabel={t('filter.ownerAny')} options={owners.map((o) => ({ value: o, label: o }))} />
        <FilterChip label={t('filter.status')} value={status} onChange={setStatus} anyLabel={t('filter.statusAny')} options={['draft', 'active', 'paused'].map((s) => ({ value: s, label: t(`status.${s}`) }))} />
      </div>
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 1000 }}>
          <HeadRow cols={COLS}>
            <span>{t('col.sequence')}</span><span>{t('col.owner')}</span><span>{t('col.steps')}</span><span>{t('col.status')}</span>
            <span className="text-right">{t('col.active')}</span><span className="text-right">{t('col.replyRate')}</span><span className="text-right">{t('col.meetings')}</span><span>{t('col.tasks')}</span>
          </HeadRow>
          {q.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : shown.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{rows.length ? t('noMatch') : t('empty')}</p> : shown.map((r) => (
            <BodyRow key={r.id} cols={COLS} min={64}>
              <Link href={`/${tenant}/marketing/sequences/${r.id}`} className="truncate font-semibold text-ink no-underline hover:underline">{r.name}</Link>
              <span className="flex items-center gap-2">{r.owner ? <><Initials name={r.owner} /><span className="truncate text-[13px]">{r.owner}</span></> : '—'}</span>
              <span className="flex gap-1">{r.kinds.map((k, i) => <KindTile key={i} kind={k} title={t(`kind.${k}`)} />)}</span>
              <Pill tone={TONE[r.status] ?? 'neutral'}>{t(`status.${r.status}`)}</Pill>
              <span className="text-right font-semibold tabular-nums">{f.number(r.active)}</span>
              <span className="text-right tabular-nums">{r.replyRate != null ? `${r.replyRate}%` : '—'}</span>
              <span className="text-right tabular-nums">{f.number(r.meetings)}</span>
              <span className={r.dueToday ? 'text-[13px] font-semibold text-champagne-text' : 'text-[13px]'}>{r.dueToday ? t('dueToday', { n: r.dueToday }) : '—'}</span>
            </BodyRow>
          ))}
        </div>
      </Surface>
      <Sheet open={creating} onOpenChange={setCreating} title={t('newTitle')} subtitle={t('newSubtitle')}
        footer={<div className="flex justify-end gap-2 px-6 py-4"><Button variant="ghost" onClick={() => setCreating(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!name.trim() || create.isPending} onClick={() => create.mutate(undefined)}>{t('create')}</Button></div>}>
        <form className="flex flex-col gap-4 p-6" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(undefined); }}>
          <Field label={t('name')}>{(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('namePlaceholder')} />}</Field>
        </form>
      </Sheet>
    </RelayPage>
  );
}
