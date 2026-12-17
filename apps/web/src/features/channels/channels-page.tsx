'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyState, LinkIcon, PlusIcon, RetryIcon, SettingsIcon, Skeleton, Sheet, Switch, Textarea } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useConfirm } from '@/shell/confirm';
import { SettingsPage } from '@/features/settings/chrome';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { BodyRow, HeadRow, Pill, Surface, relPrimary, type PillTone } from '@/features/relay/relay-ui';
import { btnGhost32, btnSecondary32, ChannelMark, InfoTile, MoreMenu, StatusDot, TypeChip, timeAgo, shortDate } from './ch-ui';
import { ConnectChannelSheet } from './connect-sheet';
import { MetaConnectSheet } from './meta-connect';
import { useAccounts, useChannelAction, useSummary, useTemplates, type Account, type Template } from './ch-data';
import { MAX_QUICK_REPLIES, parseQuickReplies, quickRepliesText } from './quick-replies';

export { CREDENTIAL_FIELDS } from './connect-sheet';
export type { Account } from './ch-data';

const COLS = 'minmax(0,1.1fr) 104px 120px 112px minmax(0,1fr) 40px';
const LANG: Record<string, string> = { en: 'English', pcm: 'Pidgin', ha: 'Hausa', yo: 'Yoruba', ig: 'Igbo', fr: 'French' };

/** One row per template name: its languages together, and the status that needs the most attention. */
export type TemplateGroup = { name: string; category: string; languages: string[]; status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED'; reason: string | null; unsubmitted: string[]; submittedAt: string | null };
export function groupTemplates(list: Template[]): TemplateGroup[] {
  const by = new Map<string, Template[]>();
  for (const x of list) by.set(x.name, [...(by.get(x.name) ?? []), x]);
  return [...by.entries()].map(([name, rows]) => {
    const has = (s: string) => rows.some((r) => r.status === s);
    const status: TemplateGroup['status'] = has('REJECTED') ? 'REJECTED' : has('PAUSED') ? 'PAUSED' : rows.every((r) => r.status === 'APPROVED') ? 'APPROVED' : 'PENDING';
    return {
      name, category: rows[0]!.category, languages: rows.map((r) => r.language), status,
      reason: rows.find((r) => r.reason)?.reason ?? null, unsubmitted: rows.filter((r) => r.submitted === false).map((r) => r.id),
      submittedAt: rows.map((r) => r.submittedAt ?? '').filter(Boolean).sort().at(-1) ?? null,
    };
  });
}

const STATUS_TONE: Record<TemplateGroup['status'], PillTone | 'review'> = { APPROVED: 'jade', PENDING: 'review', REJECTED: 'critical', PAUSED: 'champagne' };

function Templates({ account, templates }: { account: Account; templates: Template[] }) {
  const t = useTranslations('channels');
  const tc = useTranslations('chan.channels');
  const locale = useLocale();
  const sync = useChannelAction(() => api.post<{ data: { synced: number } }>(`/channels/accounts/${account.id}/sync-templates`, {}), { success: (r) => t('synced', { count: r.data.synced }) });
  const addStandard = useChannelAction(() => api.post('/channels/templates/standard', {}));
  const submit = useChannelAction((id: string) => api.post(`/channels/templates/${id}/submit`, {}), { success: t('submitted') });
  const groups = groupTemplates(templates.filter((x) => x.channelAccountId === account.id));
  const langs = (g: TemplateGroup) => g.languages.map((l) => LANG[l] ?? l).join(', ');
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
          <span className="text-[14px] font-semibold">{t('templates')}</span>
          <span className="text-[12px] text-slate">{tc('templatesHint')}</span>
        </span>
        <button type="button" className={btnGhost32} disabled={sync.isPending} onClick={() => sync.mutate(undefined)}><RetryIcon size={16} />{tc('sync')}</button>
        <button type="button" className={btnSecondary32} disabled={addStandard.isPending} onClick={() => addStandard.mutate(undefined)}><PlusIcon size={16} />{t('addStandard')}</button>
      </div>
      {groups.length === 0 ? (
        <p className="m-0 rounded-[12px] bg-surface-sunken p-4 text-[13px] text-slate">{tc('noTemplates')}</p>
      ) : (
        <div role="table" aria-label={t('templates')} className="overflow-hidden rounded-[12px] shadow-[0_0_0_1px_var(--k-ring)]">
          <HeadRow cols={COLS}><span>{tc('col.template')}</span><span>{tc('col.type')}</span><span>{tc('col.languages')}</span><span>{tc('col.status')}</span><span>{tc('col.use')}</span><span /></HeadRow>
          {groups.map((g) => {
            const tone = STATUS_TONE[g.status];
            return (
              <BodyRow key={g.name} cols={COLS} className="last:border-b-0">
                <span className="truncate font-mono text-[12px] text-ink">{g.name}</span>
                <TypeChip>{t(`category.${g.category}`)}</TypeChip>
                <span className="truncate text-[13px] text-slate-strong">{langs(g)}</span>
                {tone === 'review'
                  ? <span className="inline-flex h-6 flex-none items-center justify-self-start rounded-full bg-status-available-tint px-2 text-[12px] font-semibold text-status-available-text">{tc('inReview')}</span>
                  : <Pill tone={tone}>{t(`templateStatus.${g.status}`)}</Pill>}
                <span className="flex min-w-0 items-center gap-2 text-[13px]">
                  {g.unsubmitted.length > 0 ? (
                    <button type="button" className={btnSecondary32} disabled={submit.isPending} onClick={() => g.unsubmitted.forEach((id) => submit.mutate(id))}>{t('submit')}</button>
                  ) : g.status === 'REJECTED' ? (
                    <span role="alert" className="truncate text-status-critical-text">{g.reason ?? tc('rejectedNoReason')}</span>
                  ) : g.status === 'APPROVED' ? (
                    <span className="truncate text-slate">{tc('ready')}</span>
                  ) : (
                    <span className="truncate text-slate">{tc('submittedOn', { date: shortDate(g.submittedAt, locale) })}</span>
                  )}
                  {g.unsubmitted.length > 0 && g.reason ? <span role="alert" className="truncate text-status-critical-text">{g.reason}</span> : null}
                </span>
                <MoreMenu label={tc('templateActions')} items={[{ label: t('submit'), disabled: g.unsubmitted.length === 0, onSelect: () => g.unsubmitted.forEach((id) => submit.mutate(id)) }]} />
              </BodyRow>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Settings of one connection: its name, number, on/off switch and the developer details (webhook address, which secrets are stored). */
export function AccountSheet({ account, onOpenChange }: { account: Account | null; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('channels');
  const tc = useTranslations('chan.channels');
  const [draft, setDraft] = useState<{ id: string; name: string; identifier: string; quickReplies: string } | null>(null);
  const d = account ? (draft?.id === account.id ? draft : { id: account.id, name: account.name, identifier: account.identifier ?? '', quickReplies: quickRepliesText(account.config) }) : null;
  const save = useChannelAction((v: Record<string, unknown>) => api.patch(`/channels/accounts/${account!.id}`, v), { success: tc('saved') });
  const tooManyReplies = !!d && d.quickReplies.split('\n').filter((x) => x.trim()).length > MAX_QUICK_REPLIES;
  return (
    <Sheet open={!!account} onOpenChange={(o) => { if (!o) setDraft(null); onOpenChange(o); }} title={account?.name ?? ''} subtitle={account ? `${t(`kinds.${account.kind}`)} · ${t.has(`providers.${account.provider}`) ? t(`providers.${account.provider}`) : account.provider}` : ''} closeLabel={tc('close')} className="!max-w-[480px]"
      footer={account && d ? (
        <>
          <button type="button" className={btnSecondary32} onClick={() => { setDraft(null); onOpenChange(false); }}>{tc('cancel')}</button>
          <button type="button" className={relPrimary} disabled={!d.name.trim() || tooManyReplies || save.isPending} onClick={() => save.mutate({ name: d.name.trim(), identifier: d.identifier.trim() || null, ...(account.kind === 'WEBCHAT' ? { config: { ...account.config, quickReplies: parseQuickReplies(d.quickReplies) } } : {}) })}>{tc('save')}</button>
        </>
      ) : undefined}>
      {account && d && (
        <div className="flex flex-col gap-5 p-6">
          <Labelled label={t('name')}>{(id) => <YouInput id={id} maxLength={120} value={d.name} onChange={(e) => setDraft({ ...d, name: e.target.value })} />}</Labelled>
          <Labelled label={t('identifier')} hint={t('identifierHint')}>{(id) => <YouInput id={id} maxLength={120} value={d.identifier} onChange={(e) => setDraft({ ...d, identifier: e.target.value })} />}</Labelled>
          {account.kind === 'WEBCHAT' && (
            <Labelled label={tc('quickReplies')} hint={tc('quickRepliesHint', { max: MAX_QUICK_REPLIES })} error={tooManyReplies ? tc('quickRepliesTooMany', { max: MAX_QUICK_REPLIES }) : undefined}>{(id) => <Textarea id={id} rows={4} value={d.quickReplies} onChange={(e) => setDraft({ ...d, quickReplies: e.target.value })} />}</Labelled>
          )}
          <div className="flex items-start gap-4">
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-[14px] font-medium">{tc('active')}</span>
              <span className="text-[13px] leading-normal text-slate">{tc('activeHint')}</span>
            </span>
            <Switch aria-label={tc('active')} checked={account.status === 'ACTIVE'} onCheckedChange={(v) => save.mutate({ status: v ? 'ACTIVE' : 'DISABLED' })} />
          </div>
          <section className="flex flex-col gap-2 border-t border-divider pt-5">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{tc('developer')}</span>
            <span className="text-[13px] font-medium">{t('webhook')}</span>
            <code className="break-all rounded-[10px] bg-surface-sunken p-3 font-mono text-[12px] text-slate-strong">{account.webhookUrl}</code>
            <span className="text-[13px] font-medium">{tc('secretsStored')}</span>
            <span className="text-[13px] text-slate">{account.credentialKeys.length ? account.credentialKeys.map((k) => (t.has(`credential.${k}`) ? t(`credential.${k}`) : k)).join(', ') : tc('noSecrets')}</span>
          </section>
        </div>
      )}
    </Sheet>
  );
}

function AccountCard({ account, templates, lastInbound, onSettings }: { account: Account; templates: Template[]; lastInbound?: string; onSettings: () => void }) {
  const t = useTranslations('channels');
  const tc = useTranslations('chan.channels');
  const locale = useLocale();
  const confirm = useConfirm();
  const toggle = useChannelAction((status: string) => api.patch(`/channels/accounts/${account.id}`, { status }));
  const remove = useChannelAction(() => api.delete(`/channels/accounts/${account.id}`));
  const wa = account.kind === 'WHATSAPP';
  const own = templates.filter((x) => x.channelAccountId === account.id);
  const on = account.status === 'ACTIVE';
  const provider = t.has(`providers.${account.provider}`) ? t(`providers.${account.provider}`) : account.provider;
  return (
    <Surface className="flex flex-col gap-4 px-6 py-5">
      <div className="flex flex-wrap items-center gap-3">
        <ChannelMark kind={account.kind} />
        <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {account.name}
            <StatusDot tone={on ? 'ok' : 'off'}>{on ? tc('working') : t('status.DISABLED')}</StatusDot>
          </span>
          <span className="truncate text-[13px] text-slate">{[account.displayPhone ?? account.identifier, provider].filter(Boolean).join(' · ')}</span>
        </span>
        <button type="button" className={btnSecondary32} onClick={onSettings}><SettingsIcon size={16} />{tc('settings')}</button>
        <MoreMenu label={tc('actions')} items={[
          { label: tc('settings'), onSelect: onSettings },
          { label: on ? tc('disable') : tc('enable'), onSelect: () => toggle.mutate(on ? 'DISABLED' : 'ACTIVE') },
          { label: t('remove'), danger: true, onSelect: async () => { if (await confirm({ title: tc('removeTitle', { name: account.name }), description: tc('removeBody'), danger: true })) remove.mutate(undefined); } },
        ]} />
      </div>
      <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        {account.qualityRating !== null || wa ? <InfoTile label={tc('quality')}>{account.qualityRating ?? '—'}</InfoTile> : null}
        <InfoTile label={tc('lastIn')}>{timeAgo(lastInbound, locale)}</InfoTile>
        {wa ? <InfoTile label={tc('approved')}>{own.filter((x) => x.status === 'APPROVED').length}</InfoTile> : null}
        <InfoTile label={tc('provider')}>{provider}</InfoTile>
      </div>
      {wa ? <Templates account={account} templates={templates} /> : null}
    </Surface>
  );
}

export function ChannelsPage() {
  const t = useTranslations('channels');
  const tc = useTranslations('chan.channels');
  const accounts = useAccounts();
  const templates = useTemplates();
  const summary = useSummary();
  const search = useSearchParams();
  const router = useRouter();
  const [connect, setConnect] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const list = accounts.data ?? [];
  const connectBtn = <button type="button" className={relPrimary} onClick={() => setConnect(true)}><PlusIcon size={16} />{t('add')}</button>;
  return (
    <SettingsPage wide title={t('title')} description={tc('description')} actions={connectBtn}>
      {accounts.isLoading ? <Skeleton className="h-40 w-full" /> : list.length === 0 ? (
        <EmptyState title={t('none')} description={tc('emptyHint')} action={connectBtn} />
      ) : list.map((a) => <AccountCard key={a.id} account={a} templates={templates.data ?? []} lastInbound={summary.data?.lastInbound[a.id]} onSettings={() => setEditing(a.id)} />)}
      <p className="m-0 flex items-center gap-2 text-[13px] text-slate"><LinkIcon size={14} aria-hidden />{tc('webhookNote')}</p>
      <ConnectChannelSheet open={connect} onOpenChange={setConnect} />
      <MetaConnectSheet sessionId={search.get('metaConnect')} error={search.get('metaError')} onClose={() => router.replace(window.location.pathname)} />
      <AccountSheet account={list.find((a) => a.id === editing) ?? null} onOpenChange={(o) => { if (!o) setEditing(null); }} />
    </SettingsPage>
  );
}
