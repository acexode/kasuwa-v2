'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CheckIcon, EmptyState, PlusIcon, Sheet, Skeleton, Switch } from '@kasuwa/ui';
import { useQuery } from '@tanstack/react-query';
import { api, getTenant } from '@/lib/api';
import { qk } from '@/lib/query-client';
import { useAuth } from '@/lib/auth';
import { useConfirm } from '@/shell/confirm';
import { useAction, useList } from '@/features/email/hooks';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '@/features/settings/chrome';
import { Labelled, ToggleRow, YouInput } from '@/features/settings/you-ui';
import { BodyRow, HeadRow, Surface, relPrimary } from '@/features/relay/relay-ui';
import { EmailPageTabs } from '@/features/settings-accounts/sending-domains-page';
import { btnGhost32, btnSecondary32, CardHead, fmt, MoreMenu, TypeChip, shortDate } from './ch-ui';
import { TopicUnsubscribesCard } from './topic-unsubscribes-card';

export type Topic = { id: string; name: string; description: string | null; alwaysSent: boolean; subscribed: number; optedOut: number };
export type Suppression = { email: string; reason: string; created_at: string };

const TOPIC_COLS = 'minmax(0,1fr) 120px 120px 120px 40px';
const SUPP_COLS = 'minmax(0,1fr) minmax(0,1fr) 120px 88px 40px';

/** `ad••••@gmail.com`: the address of someone who unsubscribed or complained stays out of sight. Bounces and hand-added rows show in full. */
export const maskEmail = (email: string): string => {
  const [local = '', host = ''] = email.split('@');
  return `${local.slice(0, 2)}••••@${host}`;
};
const reasonKey = (r: string) => (r === 'unsubscribe' ? 'unsubscribe' : r === 'complaint' ? 'complaint' : r === 'bounce' ? 'bounce' : 'manual');
const howKey = (r: string) => (r === 'unsubscribe' ? 'footer' : r === 'manual' ? 'manual' : 'automatic');

function TopicSheet({ open, topic, onOpenChange }: { open: boolean; topic: Topic | null; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('chan.email.topics');
  const [draft, setDraft] = useState<{ key: string; name: string; description: string; alwaysSent: boolean } | null>(null);
  const key = topic?.id ?? 'new';
  const d = draft?.key === key ? draft : { key, name: topic?.name ?? '', description: topic?.description ?? '', alwaysSent: topic?.alwaysSent ?? false };
  const save = useAction(
    () => (topic
      ? api.patch(`/campaigns/topics/${topic.id}`, { name: d.name.trim(), description: d.description.trim() || null, alwaysSent: d.alwaysSent })
      : api.post('/campaigns/topics', { name: d.name.trim(), description: d.description.trim() || undefined, alwaysSent: d.alwaysSent })),
    { success: t('saved'), onDone: () => { setDraft(null); onOpenChange(false); } },
  );
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) setDraft(null); onOpenChange(o); }} title={topic ? t('editTitle') : t('newTitle')} subtitle={t('sheetHint')} closeLabel={t('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => { setDraft(null); onOpenChange(false); }}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!d.name.trim() || save.isPending} onClick={() => save.mutate(undefined)}>{t('save')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('name')}>{(id) => <YouInput id={id} value={d.name} onChange={(e) => setDraft({ ...d, name: e.target.value })} />}</Labelled>
        <Labelled label={t('description')}>{(id) => <YouInput id={id} value={d.description} onChange={(e) => setDraft({ ...d, description: e.target.value })} />}</Labelled>
        <div className="flex items-start gap-4">
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="text-[14px] font-medium">{t('alwaysSent')}</span>
            <span className="text-[13px] leading-normal text-slate">{t('alwaysSentHint')}</span>
          </span>
          <Switch aria-label={t('alwaysSent')} checked={d.alwaysSent} onCheckedChange={(v) => setDraft({ ...d, alwaysSent: v })} />
        </div>
      </div>
    </Sheet>
  );
}

function AddressSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('chan.email.suppression');
  const [email, setEmail] = useState('');
  const add = useAction(() => api.post('/campaigns/suppressions', { email: email.trim() }), { success: t('added'), onDone: () => { setEmail(''); onOpenChange(false); } });
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('addTitle')} subtitle={t('addHint')} closeLabel={t('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={btnSecondary32} onClick={() => onOpenChange(false)}>{t('cancel')}</button><button type="button" className={relPrimary} disabled={!valid || add.isPending} onClick={() => add.mutate(undefined)}>{t('add')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('email')}>{(id) => <YouInput id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Labelled>
      </div>
    </Sheet>
  );
}

function Preview({ topics }: { topics: Topic[] }) {
  const t = useTranslations('chan.email.preview');
  const { tenant } = useParams<{ tenant: string }>();
  const { state } = useAuth();
  const name = state.me?.memberships.find((m) => m.slug === tenant)?.name ?? tenant;
  const optional = topics.filter((x) => !x.alwaysSent);
  return (
    <Surface className="flex flex-col gap-3 p-5">
      <span className="text-[12px] font-medium tracking-[0.06em] text-slate uppercase">{t('title')}</span>
      <div className="flex flex-col gap-3 rounded-[12px] bg-surface-sunken p-4">
        <span className="text-[14px] font-semibold">{t('heading', { name })}</span>
        {optional.map((x, i) => (
          <span key={x.id} className="flex items-center gap-2 text-[13px]">
            <span aria-hidden className={`flex size-4 flex-none items-center justify-center rounded-[4px] ${i === 1 ? 'bg-surface shadow-[inset_0_0_0_1px_var(--k-ring-control)]' : 'bg-jade text-white'}`}>{i === 1 ? null : <CheckIcon size={12} />}</span>
            {x.name}
          </span>
        ))}
        <span className="mt-1 inline-flex h-9 items-center justify-center rounded-[10px] bg-jade text-[13px] font-semibold text-white">{t('save')}</span>
        <span className="text-center text-[12px] text-slate">{t('unsubscribeAll')}</span>
      </div>
      <span className="text-[12px] text-slate">{t('note')}</span>
    </Surface>
  );
}

/** Email topics and the suppression list: what people can opt out of, who never gets marketing email, and how the preference page looks. */
export function EmailTopicsPage() {
  const t = useTranslations('chan.email');
  const locale = useLocale();
  const confirm = useConfirm();
  const topics = useList<Topic>('/campaigns/topics');
  const supp = useList<Suppression>('/campaigns/suppressions');
  const remove = useAction((id: string) => api.delete(`/campaigns/topics/${id}`));
  const unblock = useAction((email: string) => api.delete(`/campaigns/suppressions/${encodeURIComponent(email)}`), { success: t('suppression.removed') });
  const [sheet, setSheet] = useState<{ open: boolean; topic: Topic | null }>({ open: false, topic: null });
  const [addr, setAddr] = useState(false);
  const list = topics.data ?? [];
  const rows = supp.data ?? [];
  return (
    <SettingsPage wide title={t('title')} description={t('description')} tabs={<EmailPageTabs active="topics" />}
      aside={<Preview topics={list} />}>
      <Surface className="flex flex-col">
        <div className="px-6 py-5"><CardHead title={t('topics.title')} hint={t('topics.hint')} actions={<button type="button" className={btnSecondary32} onClick={() => setSheet({ open: true, topic: null })}><PlusIcon size={16} />{t('topics.new')}</button>} /></div>
        {topics.isLoading ? <Skeleton className="m-6 h-20" /> : list.length === 0 ? <div className="border-t border-ring p-6"><EmptyState title={t('topics.empty')} description={t('topics.emptyHint')} /></div> : (
          <div role="table" aria-label={t('topics.title')} className="border-t border-ring">
            <HeadRow cols={TOPIC_COLS}><span>{t('topics.col.topic')}</span><span>{t('topics.col.subscribed')}</span><span>{t('topics.col.optedOut')}</span><span>{t('topics.col.type')}</span><span /></HeadRow>
            {list.map((x) => (
              <BodyRow key={x.id} cols={TOPIC_COLS} min={56} className="last:border-b-0">
                <span className="flex min-w-0 flex-col"><span className="truncate text-[14px] font-medium">{x.name}</span>{x.description ? <span className="truncate text-[12px] text-slate">{x.description}</span> : null}</span>
                <span className="tabular-nums">{fmt(x.subscribed, locale)}</span>
                <span className="tabular-nums">{x.alwaysSent ? '—' : fmt(x.optedOut, locale)}</span>
                <TypeChip tone={x.alwaysSent ? 'jade' : 'neutral'}>{x.alwaysSent ? t('topics.always') : t('topics.canOptOut')}</TypeChip>
                <MoreMenu label={t('topics.actions')} items={[
                  { label: t('topics.edit'), onSelect: () => setSheet({ open: true, topic: x }) },
                  { label: t('topics.delete'), danger: true, onSelect: async () => { if (await confirm({ title: t('topics.deleteTitle', { name: x.name }), description: t('topics.deleteBody'), danger: true })) remove.mutate(x.id); } },
                ]} />
              </BodyRow>
            ))}
          </div>
        )}
      </Surface>

      <Surface className="flex flex-col">
        <div id="suppression" className="px-6 py-5"><CardHead title={t('suppression.title', { count: rows.length })} hint={t('suppression.hint')} actions={<button type="button" className={btnGhost32} onClick={() => setAddr(true)}><PlusIcon size={16} />{t('suppression.add')}</button>} /></div>
        {supp.isLoading ? <Skeleton className="m-6 h-20" /> : rows.length === 0 ? <div className="border-t border-ring p-6"><EmptyState title={t('suppression.empty')} /></div> : (
          <div role="table" aria-label={t('suppression.title', { count: rows.length })} className="border-t border-ring">
            <HeadRow cols={SUPP_COLS}><span>{t('suppression.col.address')}</span><span>{t('suppression.col.why')}</span><span>{t('suppression.col.how')}</span><span>{t('suppression.col.since')}</span><span /></HeadRow>
            {rows.map((s) => (
              <BodyRow key={s.email} cols={SUPP_COLS} className="last:border-b-0">
                <span className="truncate text-ink">{s.reason === 'unsubscribe' || s.reason === 'complaint' ? maskEmail(s.email) : s.email}</span>
                <span className="truncate text-[14px] text-slate-strong">{t(`suppression.why.${reasonKey(s.reason)}`)}</span>
                <TypeChip>{t(`suppression.how.${howKey(s.reason)}`)}</TypeChip>
                <span className="text-[13px] text-slate">{shortDate(s.created_at, locale)}</span>
                <MoreMenu label={t('suppression.actions')} items={[{ label: t('suppression.remove'), disabled: s.reason === 'bounce' || s.reason === 'complaint', onSelect: () => unblock.mutate(s.email) }]} />
              </BodyRow>
            ))}
          </div>
        )}
      </Surface>
      <TopicUnsubscribesCard />
      <TopicSheet key={sheet.topic?.id ?? 'new'} open={sheet.open} topic={sheet.topic} onOpenChange={(o) => setSheet({ ...sheet, open: o })} />
      <AddressSheet open={addr} onOpenChange={setAddr} />
    </SettingsPage>
  );
}

export type SendingSettings = { defaultFromName: string | null; defaultFromEmail: string | null; replyTo: string | null; trackOpens: boolean; trackClicks: boolean };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blankOk = (v: string): boolean => !v.trim() || EMAIL_RE.test(v.trim());

/** Email → Sending settings: the default sender, reply-to and open/click tracking every email the workspace sends starts from. */
export function EmailSettingsPage() {
  const t = useTranslations('chan.email');
  const s = useTranslations('chan.email.settingsTab');
  const profile = useQuery({ queryKey: qk(getTenant(), 'me', 'profile'), queryFn: async () => (await api.get<{ data: { permissionFlags: string[] } }>('/me/profile')).data });
  const isAdmin = profile.data?.permissionFlags.includes('WORKSPACE') ?? false;
  const q = useQuery({ queryKey: qk(getTenant(), 'mail', 'sending-settings'), enabled: isAdmin, queryFn: async () => (await api.get<{ data: SendingSettings }>('/email/sending-settings')).data });
  const [draft, setDraft] = useState<{ name: string; email: string; replyTo: string; opens: boolean; clicks: boolean } | null>(null);
  const [base, setBase] = useState('');
  useEffect(() => {
    if (!q.data) return;
    const d = { name: q.data.defaultFromName ?? '', email: q.data.defaultFromEmail ?? '', replyTo: q.data.replyTo ?? '', opens: q.data.trackOpens, clicks: q.data.trackClicks };
    setDraft(d);
    setBase(JSON.stringify(d));
  }, [q.data]);
  const valid = !!draft && blankOk(draft.email) && blankOk(draft.replyTo);
  const dirty = !!draft && JSON.stringify(draft) !== base;
  const save = useAction(() => api.put('/email/sending-settings', {
    defaultFromName: draft!.name.trim() || null, defaultFromEmail: draft!.email.trim() || null, replyTo: draft!.replyTo.trim() || null, trackOpens: draft!.opens, trackClicks: draft!.clicks,
  }), { success: s('saved') });
  const patch = (p: Partial<NonNullable<typeof draft>>) => setDraft((d) => (d ? { ...d, ...p } : d));
  return (
    <SettingsPage wide title={t('title')} description={t('description')} tabs={<EmailPageTabs active="settings" />}>
      {profile.isPending || (isAdmin && !draft) ? <Skeleton className="h-40 w-full" /> : !isAdmin ? (
        <Surface className="p-6"><EmptyState title={s('adminOnly')} /></Surface>
      ) : draft ? (
        <>
          <SettingsCard>
            <SettingsBlock title={s('sender.title')} description={s('sender.hint')}>
              <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                <Labelled label={s('sender.name')}>{(id) => <YouInput id={id} value={draft.name} maxLength={120} onChange={(e) => patch({ name: e.target.value })} />}</Labelled>
                <Labelled label={s('sender.email')} error={blankOk(draft.email) ? undefined : s('invalidEmail')}>{(id) => <YouInput id={id} type="email" value={draft.email} placeholder="hello@yourcompany.com" aria-invalid={!blankOk(draft.email)} onChange={(e) => patch({ email: e.target.value })} />}</Labelled>
              </div>
              <span className="text-[13px] leading-normal text-slate">{s('sender.note')}</span>
            </SettingsBlock>
            <SettingsBlock title={s('replyTo.title')} description={s('replyTo.hint')}>
              <div className="w-full max-w-md"><Labelled label={s('replyTo.label')} error={blankOk(draft.replyTo) ? undefined : s('invalidEmail')}>{(id) => <YouInput id={id} type="email" value={draft.replyTo} placeholder="support@yourcompany.com" aria-invalid={!blankOk(draft.replyTo)} onChange={(e) => patch({ replyTo: e.target.value })} />}</Labelled></div>
            </SettingsBlock>
            <SettingsBlock title={s('tracking.title')} description={s('tracking.hint')}>
              <ToggleRow title={s('tracking.opens')} hint={s('tracking.opensHint')} checked={draft.opens} onChange={(v) => patch({ opens: v })} />
              <ToggleRow title={s('tracking.clicks')} hint={s('tracking.clicksHint')} checked={draft.clicks} onChange={(v) => patch({ clicks: v })} />
            </SettingsBlock>
          </SettingsCard>
          <SaveBar dirty={dirty} canSave={valid} saving={save.isPending} summary={s('summary')} onSave={() => { if (valid) save.mutate(undefined); }} onDiscard={() => setDraft(JSON.parse(base) as typeof draft)} />
        </>
      ) : null}
    </SettingsPage>
  );
}
