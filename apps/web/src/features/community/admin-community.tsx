'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, CheckIcon, Input, Skeleton, WarningIcon } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { RelayTabs, relBtn } from '@/features/relay/relay-ui';
import { SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { useData, type Member, type Role } from '@/features/settings/security/use-s1';
import { AsideCard, ToggleRow } from '@/features/settings/you-ui';
import { KeyValue, TokenChip, agoLabel } from '@/features/settings/ws-ui';
import { useAdminAction, useAdminList } from '../portal/admin-hooks';

type Item = { id: string; title?: string; body: string | null; status: string; author: string | null; flagCount: number; createdAt: string; escalated?: boolean };
type Queue = { topics: Item[]; replies: Item[] };
type Category = { id: string; name: string; requiresModeration: boolean };
type Entry = { kind: 'topics' | 'replies'; item: Item };

const initialsOf = (n: string | null) => (n ?? '?').split(/\s+/).map((p) => Array.from(p)[0]).slice(0, 2).join('').toUpperCase();

/** Staff view of the customer forum: what is waiting or reported, who moderates, and which categories review posts first. */
export function CommunityAdminPage() {
  const t = useTranslations('community.admin');
  const tn = useTranslations('w20b');
  const locale = useLocale();
  const q = useAdminList<Queue>('community', '/community/moderation-queue');
  const cats = useAdminList<Category[]>('community', '/records/communityCategory');
  const roles = useData<Role[]>('/roles');
  const members = useData<(Member & { status: string })[]>('/members/admin');
  const [tab, setTab] = useState<'waiting' | 'reported'>('waiting');
  const act = useAdminAction('community', (v: { kind: 'topics' | 'replies'; id: string; action: string }) => api.post(`/community/${v.kind}/${v.id}/${v.action}`));
  const escalate = useAdminAction('community', (id: string) => api.post(`/community/topics/${id}/escalate`), { success: t('escalated') });
  const [newCat, setNewCat] = useState('');
  const addCat = useAdminAction('community', (name: string) => api.post('/records/communityCategory', { name }), { success: tn('community.categoryAdded'), onDone: () => setNewCat('') });
  const moderate = useAdminAction('community', (v: { id: string; on: boolean }) => api.patch(`/records/communityCategory/${v.id}`, { requiresModeration: v.on }));

  const all: Entry[] = [...(q.data?.topics ?? []).map((item) => ({ kind: 'topics' as const, item })), ...(q.data?.replies ?? []).map((item) => ({ kind: 'replies' as const, item }))];
  const waiting = all.filter((e) => e.item.status === 'PENDING');
  const reported = all.filter((e) => e.item.flagCount > 0);
  const shown = tab === 'waiting' ? waiting : reported;
  const now = Date.now();
  const ago = (iso: string) => agoLabel(iso, now, { now: tn('members.justNow'), min: (n) => tn('members.minAgo', { n }), hour: (n) => tn('members.hourAgo', { n }), day: (n) => tn('members.dayAgo', { n }) }, locale);
  const modRoles = new Set((roles.data ?? []).filter((r) => r.flags.includes('COMMUNITY_MODERATE')).map((r) => r.id));
  const moderators = (members.data ?? []).filter((m) => m.status === 'active' && m.roleIds.some((id) => modRoles.has(id)));

  const card = (e: Entry) => {
    const i = e.item;
    return (
      <li key={`${e.kind}:${i.id}`} className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-start gap-3">
          <span aria-hidden className="inline-flex size-8 flex-none items-center justify-center rounded-full bg-seg-track text-[12px] font-semibold text-slate-strong">{initialsOf(i.author)}</span>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[14px] font-semibold">{i.author ?? tn('community.unknownAuthor')}</span>
            <span className="text-[12px] text-slate">{i.title ?? t('reply')} · {ago(i.createdAt)}</span>
          </div>
        </div>
        {i.title ? <p className="m-0 text-[15px] font-semibold">{i.title}</p> : null}
        {i.body ? <p className="m-0 whitespace-pre-wrap text-[14px] leading-relaxed">{i.body.slice(0, 400)}</p> : null}
        <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-3">
          <span className={`flex items-center gap-1.5 text-[13px] ${i.flagCount > 0 ? 'text-champagne-text' : 'text-slate'}`}>
            {i.flagCount > 0 ? <WarningIcon size={14} aria-hidden /> : null}
            {i.flagCount > 0 ? t('flags', { count: i.flagCount }) : tn('community.firstLook')}
          </span>
          <span className="flex-1" />
          {kindHasEscalate(e) && <button type="button" className="rounded-menu px-2.5 py-1.5 text-[13px] font-medium text-slate-strong hover:bg-seg-track" onClick={() => escalate.mutate(i.id)}>{t('toTicket')}</button>}
          <button type="button" className="rounded-menu px-2.5 py-1.5 text-[13px] font-medium text-slate-strong hover:bg-seg-track" onClick={() => act.mutate({ kind: e.kind, id: i.id, action: 'hide' })}>{tn('community.remove')}</button>
          {i.flagCount > 0 && <button type="button" className={relBtn} onClick={() => act.mutate({ kind: e.kind, id: i.id, action: 'dismiss_flags' })}>{t('dismiss')}</button>}
          {i.status === 'PENDING' && <button type="button" className={relBtn} onClick={() => act.mutate({ kind: e.kind, id: i.id, action: 'approve' })}><CheckIcon size={14} aria-hidden />{t('approve')}</button>}
        </div>
      </li>
    );
  };

  return (
    <SettingsPage
      wide
      title={tn('community.title')}
      description={tn('community.description')}
      aside={
        <AsideCard title={tn('community.queue')}>
          <div className="flex flex-col gap-2.5">
            <KeyValue label={tn('community.topicsWaiting')}>{(q.data?.topics ?? []).filter((x) => x.status === 'PENDING').length}</KeyValue>
            <KeyValue label={tn('community.repliesWaiting')}>{(q.data?.replies ?? []).filter((x) => x.status === 'PENDING').length}</KeyValue>
            <KeyValue label={tn('community.reported')}>{reported.length}</KeyValue>
          </div>
        </AsideCard>
      }
    >
      <RelayTabs label={t('title')} value={tab} onChange={(k) => setTab(k as typeof tab)} tabs={[{ key: 'waiting', label: tn('community.tabWaiting'), count: waiting.length }, { key: 'reported', label: tn('community.tabReported'), count: reported.length }]} />

      {q.isLoading ? <Skeleton className="h-40" /> : shown.length === 0 ? <p className="m-0 rounded-card bg-surface p-6 text-[14px] text-slate shadow-[0_0_0_1px_var(--k-ring)]">{t('empty')}</p> : <ul className="m-0 flex list-none flex-col gap-4 p-0">{shown.map(card)}</ul>}

      <SettingsCard>
        <SettingsBlock title={tn('community.before')} description={tn('community.beforeHelp')}>
          {(cats.data ?? []).map((c) => <ToggleRow key={c.id} title={tn('community.reviewIn', { name: c.name })} checked={c.requiresModeration} onChange={(on) => moderate.mutate({ id: c.id, on })} />)}
          {cats.data?.length === 0 ? <p className="m-0 text-[13px] text-slate">{tn('community.noCategories')}</p> : null}
          <div className="flex items-center gap-2">
            <Input aria-label={tn('community.categoryName')} placeholder={tn('community.categoryName')} maxLength={80} value={newCat} onChange={(e) => setNewCat(e.target.value)} />
            <Button variant="secondary" loading={addCat.isPending} disabled={!newCat.trim()} onClick={() => addCat.mutate(newCat.trim())}>{tn('community.addCategory')}</Button>
          </div>
        </SettingsBlock>
        <SettingsBlock title={tn('community.moderators')} description={tn('community.moderatorsHelp')}>
          <div className="flex flex-wrap items-center gap-2">
            {moderators.map((m) => <TokenChip key={m.id}>{m.name || m.email}</TokenChip>)}
            {moderators.length === 0 ? <span className="text-[13px] text-slate">{tn('community.noModerators')}</span> : null}
          </div>
          <p className="m-0 text-[12px] text-slate">{tn('community.moderatorsHint')}</p>
        </SettingsBlock>
      </SettingsCard>
    </SettingsPage>
  );
}

const kindHasEscalate = (e: Entry) => e.kind === 'topics' && !e.item.escalated;
