'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button, CalendarIcon, CheckIcon, CloseIcon, DropdownMenu, EmailIcon, MoreIcon, PlusIcon, SendIcon, Skeleton, Switch, cn } from '@kasuwa/ui';
import { useAction, useList } from '@/features/email/hooks';
import { Pill, relPrimary, relRowBtn } from '@/features/relay/relay-ui';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { useConfirm } from '@/shell/confirm';
import { useCalendarSync } from '@/features/calendar/use-calendar-tools';
import { SettingsBlock, SettingsCard, SettingsPage } from '../settings/chrome';
import { AsideCard, Labelled, LabelledSelect, ToggleRow, YouInput } from '../settings/you-ui';

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const portOk = (v: string) => /^\d{1,5}$/.test(v) && Number(v) >= 1 && Number(v) <= 65535;
/** An email address or a bare domain, the two things the "never log" list accepts. */
export const isBlockEntry = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) || /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(v.trim());
const relFieldBtn = relRowBtn.replace('h-8', 'h-10');

type Account = { id: string; provider: string; handle: string; scope: 'user' | 'tenant'; auth_failed_at: string | null };
type Channel = {
  id: string; connected_account_id: string; handle: string; visibility: string; contact_auto_creation: string; exclude_non_professional: boolean; exclude_groups: boolean;
  exclude_bulk: boolean; folder_policy: string; writeback_enabled: boolean; is_sync_enabled: boolean; sync_stage: string; sync_error: string | null; last_synced_at: string | null;
};
type CalChannel = { id: string; handle: string; is_sync_enabled: boolean; last_synced_at: string | null };
type Folder = { id: string; name: string; is_synced: boolean };
type Block = { id: string; kind: string; value: string };

const PROVIDER_TILE: Record<string, string> = { google: 'bg-tag-sky-dot', microsoft: 'bg-rail-disc', imap: 'bg-rail' };
const providerKey = (p: string) => (p === 'google' || p === 'microsoft' ? p : 'imap');

/** The rounded provider mark: a letter on a solid tile (the designs draw them as lettered tiles). */
function Tile({ provider, size = 40 }: { provider: string; size?: 32 | 40 }) {
  const k = providerKey(provider);
  return (
    <span aria-hidden className={cn('flex flex-none items-center justify-center rounded-menu font-bold text-fg-on-primary', PROVIDER_TILE[k], size === 40 ? 'size-10 text-[16px]' : 'size-8 text-[14px]')}>
      {k === 'google' ? 'G' : k === 'microsoft' ? 'M' : '@'}
    </span>
  );
}

function SyncRow({ icon, title, hint, children }: { icon: ReactNode; title: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-t border-divider py-3">
      <span className="flex-none text-slate-strong">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[14px] font-medium">{title}</span>
        <span className="text-[13px] text-slate">{hint}</span>
      </span>
      {children}
    </div>
  );
}

function ChannelDetails({ ch }: { ch: Channel }) {
  const t = useTranslations('accounts');
  const ty = useTranslations('you.accounts');
  const [open, setOpen] = useState(false);
  const folders = useList<Folder>(`/message-channels/${ch.id}/folders`);
  const patch = useAction((p: Record<string, unknown>) => api.patch(`/message-channels/${ch.id}`, p));
  const sync = useAction(() => api.post(`/message-channels/${ch.id}/sync`), { success: t('synced') });
  const folder = useAction((v: { id: string; isSynced: boolean }) => api.patch(`/message-channels/${ch.id}/folders/${v.id}`, { isSynced: v.isSynced }));
  return (
    <div className="flex flex-col gap-3 border-t border-divider py-3">
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="rounded-menu px-2 py-1 text-[13px] font-medium text-jade-link outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus">{ty('syncSettings')}</button>
        <Pill tone={ch.sync_stage === 'failed' ? 'critical' : ch.sync_stage === 'idle' ? 'jade' : 'neutral'}>{t(`stage.${ch.sync_stage}`)}</Pill>
        {ch.sync_error && <span className="text-[13px] text-status-critical-text">{ch.sync_error}</span>}
        <Button size="sm" className="ml-auto" loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('syncNow')}</Button>
      </div>
      {open && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <LabelledSelect label={t('contactPolicy')} value={ch.contact_auto_creation} onValueChange={(v) => patch.mutate({ contactAutoCreation: v })} options={['sent_and_received', 'sent', 'none'].map((v) => ({ value: v, label: t(`policy.${v}`) }))} />
            <LabelledSelect label={t('folderPolicy')} value={ch.folder_policy} onValueChange={(v) => patch.mutate({ folderPolicy: v })} options={['all', 'selected'].map((v) => ({ value: v, label: t(`folders.${v}`) }))} />
          </div>
          <ToggleRow title={t('excludeGroups')} checked={ch.exclude_groups} onChange={(v) => patch.mutate({ excludeGroups: v })} />
          {ch.folder_policy === 'selected' && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {folders.data?.map((f) => <li key={f.id}><ToggleRow title={f.name} checked={f.is_synced} onChange={(v) => folder.mutate({ id: f.id, isSynced: v })} /></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function AccountCard({ a, channels, cal }: { a: Account; channels: Channel[]; cal: CalChannel | undefined }) {
  const t = useTranslations('accounts');
  const ty = useTranslations('you.accounts');
  const f = useFormat();
  const confirm = useConfirm();
  const remove = useAction((id: string) => api.delete(`/connected-accounts/${id}`), { success: t('removed') });
  const calPatch = useAction((v: { id: string; on: boolean }) => api.patch(`/calendar/channels/${v.id}`, { isSyncEnabled: v.on }));
  const patch = useAction((v: { id: string; p: Record<string, unknown> }) => api.patch(`/message-channels/${v.id}`, v.p));
  const reconnect = async () => {
    const provider = a.provider === 'microsoft' ? 'microsoft' : 'google';
    const r = await api.get<{ data: { url: string } }>(`/connected-accounts/oauth/${provider}/start`, { query: { capabilities: 'mail,calendar' } });
    window.location.href = r.data.url;
  };
  const tw = useTranslations('w24b.bk');
  const calSync = useCalendarSync();
  const [calSyncing, setCalSyncing] = useState(false);
  const syncCalendar = async (id: string) => {
    setCalSyncing(true);
    try {
      const r = await calSync.sync(id);
      if (r.status === 'synced') notify.success(r.skippedPrivate ? tw('syncedSkipped', { count: r.upserted, skipped: r.skippedPrivate }) : tw('synced', { count: r.upserted }));
      else if (r.status === 'throttled' || r.status === 'retry') notify.info(tw('syncThrottled'));
      else if (r.status === 'disabled') notify.info(tw('syncDisabled'));
      else notify.error(r.error ?? tw('syncFailed'));
    } catch (e) { notify.error(e); } finally { setCalSyncing(false); }
  };
  const failed = !!a.auth_failed_at;
  const p = providerKey(a.provider);
  const ch = channels[0];
  return (
    <section className="flex flex-col rounded-card bg-surface px-6 pb-3 pt-6 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center gap-3 pb-4">
        <Tile provider={a.provider} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[16px] font-semibold">{ty(`providers.${p}`)}</span>
          <span className="truncate text-[13px] text-slate">
            {a.handle}{failed ? ` · ${ty('tokenExpired', { when: f.date(a.auth_failed_at!, 'short') })}` : ''}
          </span>
        </span>
        {a.scope === 'tenant' && <Pill tone="neutral">{t('shared')}</Pill>}
        <Pill tone={failed ? 'champagne' : 'jade'}>{failed ? ty('needsSignIn') : ty('syncing')}</Pill>
        <DropdownMenu
          align="end"
          trigger={<button type="button" aria-label={ty('more')} className="flex size-8 items-center justify-center rounded-nav text-slate outline-none hover:bg-seg-track focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={18} /></button>}
          items={[{ label: t('disconnect'), danger: true, onSelect: async () => { if (await confirm({ title: t('disconnectConfirm', { handle: a.handle }), confirmLabel: t('disconnect'), danger: true })) remove.mutate(a.id); } }]}
        />
      </div>
      {ch && (
        <SyncRow
          icon={<EmailIcon size={16} />}
          title={ty('emailSync')}
          hint={failed ? ty('stoppedHint') : ch.last_synced_at ? ty('lastSynced', { when: f.relative(ch.last_synced_at) }) : ty('neverSynced')}
        >
          {failed
            ? <button type="button" className={relRowBtn} onClick={() => void reconnect()}>{ty('reconnect')}</button>
            : <Switch checked={ch.is_sync_enabled} aria-label={ty('emailSync')} onCheckedChange={(on) => patch.mutate({ id: ch.id, p: { isSyncEnabled: on } })} />}
        </SyncRow>
      )}
      {!failed && cal && (
        <SyncRow icon={<CalendarIcon size={16} />} title={ty('calendarSync')} hint={ty('calendarHint')}>
          {cal.is_sync_enabled && <button type="button" disabled={calSyncing} className={relRowBtn} onClick={() => void syncCalendar(cal.id)}>{tw('syncNow')}</button>}
          <Switch checked={cal.is_sync_enabled} aria-label={ty('calendarSync')} onCheckedChange={(on) => calPatch.mutate({ id: cal.id, on })} />
        </SyncRow>
      )}
      {!failed && ch && (
        <SyncRow icon={<SendIcon size={16} />} title={ty('writeback')} hint={ty('writebackHint')}>
          <Switch checked={ch.writeback_enabled} aria-label={ty('writeback')} onCheckedChange={(on) => patch.mutate({ id: ch.id, p: { writebackEnabled: on } })} />
        </SyncRow>
      )}
      {ch && <ChannelDetails ch={ch} />}
    </section>
  );
}

function ConnectImap({ onClose }: { onClose: () => void }) {
  const t = useTranslations('accounts');
  const [f, setF] = useState({ imapHost: '', imapPort: '993', smtpHost: '', smtpPort: '465', user: '', pass: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const params = () => ({
    imap: { host: f.imapHost, port: Number(f.imapPort), secure: Number(f.imapPort) === 993, user: f.user, pass: f.pass },
    smtp: { host: f.smtpHost, port: Number(f.smtpPort), secure: Number(f.smtpPort) === 465, user: f.user, pass: f.pass },
  });
  const hostBad = (v: string) => v !== '' && !HOST.test(v.trim());
  const portBad = (v: string) => v !== '' && !portOk(v);
  const ready = HOST.test(f.imapHost.trim()) && HOST.test(f.smtpHost.trim()) && portOk(f.imapPort) && portOk(f.smtpPort) && !!f.user.trim() && !!f.pass;
  const test = useAction(() => api.post<{ data: { ok: boolean; error?: string; folders?: number } }>('/connected-accounts/imap/test', { params: params() }), { onDone: () => undefined });
  const connect = useAction(() => api.post('/connected-accounts/imap', { params: params() }), { success: t('connected'), onDone: onClose });
  return (
    <div className="flex flex-col gap-3 border-t border-divider pt-4">
      <h3 className="m-0 text-[14px] font-semibold">{t('imapTitle')}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label={t('imapHost')} error={hostBad(f.imapHost) ? t('hostInvalid') : undefined}>{(id) => <YouInput id={id} value={f.imapHost} onChange={set('imapHost')} />}</Labelled>
        <Labelled label={t('imapPort')} error={portBad(f.imapPort) ? t('portInvalid') : undefined}>{(id) => <YouInput id={id} value={f.imapPort} onChange={set('imapPort')} inputMode="numeric" />}</Labelled>
        <Labelled label={t('smtpHost')} error={hostBad(f.smtpHost) ? t('hostInvalid') : undefined}>{(id) => <YouInput id={id} value={f.smtpHost} onChange={set('smtpHost')} />}</Labelled>
        <Labelled label={t('smtpPort')} error={portBad(f.smtpPort) ? t('portInvalid') : undefined}>{(id) => <YouInput id={id} value={f.smtpPort} onChange={set('smtpPort')} inputMode="numeric" />}</Labelled>
        <Labelled label={t('username')}>{(id) => <YouInput id={id} value={f.user} onChange={set('user')} autoComplete="off" />}</Labelled>
        <Labelled label={t('password')}>{(id) => <YouInput id={id} type="password" value={f.pass} onChange={set('pass')} autoComplete="new-password" />}</Labelled>
      </div>
      {test.data && (
        <p role="status" className={cn('m-0 text-[13px]', test.data.data.ok ? 'text-jade-text' : 'text-status-critical-text')}>
          {test.data.data.ok ? t('testOk', { count: test.data.data.folders ?? 0 }) : (test.data.data.error ?? t('testFailed'))}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className={relRowBtn} disabled={!ready || test.isPending} onClick={() => test.mutate(undefined)}>{t('testConnection')}</button>
        <Button variant="primary" disabled={!ready} loading={connect.isPending} onClick={() => connect.mutate(undefined)}>{t('connect')}</Button>
        <Button variant="ghost" onClick={onClose}>{t('imapCancel')}</Button>
      </div>
    </div>
  );
}

export function AccountsPage() {
  const t = useTranslations('accounts');
  const ty = useTranslations('you.accounts');
  const accounts = useList<Account>('/connected-accounts');
  const channels = useList<Channel>('/message-channels');
  const cals = useList<CalChannel>('/calendar/channels');
  const blocks = useList<Block>('/email-blocklist');
  const [blockValue, setBlockValue] = useState('');
  const [imap, setImap] = useState(false);
  const addBlock = useAction(() => api.post('/email-blocklist', { value: blockValue }), { success: t('blocked'), onDone: () => setBlockValue('') });
  const delBlock = useAction((id: string) => api.delete(`/email-blocklist/${id}`));
  const patchAll = useAction((p: Record<string, unknown>) => Promise.all((channels.data ?? []).map((c) => api.patch(`/message-channels/${c.id}`, p))));
  const oauth = async (provider: 'google' | 'microsoft') => {
    const r = await api.get<{ data: { url: string } }>(`/connected-accounts/oauth/${provider}/start`, { query: { capabilities: 'mail,calendar' } });
    window.location.href = r.data.url;
  };
  const chs = channels.data ?? [];
  const all = (pred: (c: Channel) => boolean) => chs.length > 0 && chs.every(pred);
  const visibility = chs[0]?.visibility ?? 'subject';
  const goConnect = () => document.getElementById('connect')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const tiles = [
    { id: 'google' as const, name: ty('providers.googleShort'), hint: ty('googleHint') },
    { id: 'microsoft' as const, name: ty('providers.microsoftShort'), hint: ty('microsoftHint') },
    { id: 'imap' as const, name: ty('providers.otherShort'), hint: ty('imapHint') },
  ];

  return (
    <SettingsPage
      title={ty('title')}
      description={ty('subtitle')}
      actions={<button type="button" className={relPrimary} onClick={goConnect}><PlusIcon size={16} />{ty('connect')}</button>}
      aside={
        <>
          <AsideCard title={ty('seeTitle')}>
            <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[13.5px] leading-normal text-slate-strong">
              {(['see1', 'see2', 'no1', 'no2'] as const).map((k) => (
                <li key={k} className="flex gap-2">
                  {k.startsWith('see') ? <CheckIcon size={14} className="mt-0.5 flex-none text-jade-text" strokeWidth={3} /> : <CloseIcon size={14} className="mt-0.5 flex-none text-status-critical-text" strokeWidth={3} />}
                  {ty(k)}
                </li>
              ))}
            </ul>
          </AsideCard>
          <AsideCard title={ty('sharedTitle')}>
            <p className="m-0 text-[13.5px] leading-normal text-slate-strong">{ty('sharedText')}</p>
            <LabelledSelect
              label={ty('defaultSharing')} value={visibility} onValueChange={(v) => patchAll.mutate({ visibility: v })} disabled={chs.length === 0}
              options={['metadata', 'subject', 'share_everything'].map((v) => ({ value: v, label: t(`vis.${v}`) }))}
            />
          </AsideCard>
        </>
      }
    >
      {accounts.isLoading ? <Skeleton className="h-40" /> : accounts.data?.map((a) => (
        <AccountCard key={a.id} a={a} channels={chs.filter((c) => c.connected_account_id === a.id)} cal={cals.data?.find((c) => c.handle === a.handle)} />
      ))}
      {accounts.data?.length === 0 && <p className="m-0 rounded-card bg-surface p-6 text-[14px] text-slate shadow-[0_0_0_1px_var(--k-ring)]">{ty('none')}</p>}

      <section id="connect" className="flex scroll-mt-6 flex-col gap-4 rounded-card bg-surface p-6 shadow-[0_0_0_1px_var(--k-ring)]">
        <h2 className="m-0 text-[14px] font-semibold">{ty('connectAnother')}</h2>
        <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
          {tiles.map((x) => (
            <button
              key={x.id} type="button" onClick={() => (x.id === 'imap' ? setImap((v) => !v) : void oauth(x.id))}
              className="flex items-center gap-3 rounded-nav bg-surface p-3.5 text-left shadow-[inset_0_0_0_1px_var(--k-ring-control)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"
            >
              <Tile provider={x.id} size={32} />
              <span className="flex min-w-0 flex-col">
                <span className="text-[14px] font-semibold">{x.name}</span>
                <span className="text-[13px] text-slate">{x.hint}</span>
              </span>
            </button>
          ))}
        </div>
        {imap && <ConnectImap onClose={() => setImap(false)} />}
      </section>

      <SettingsCard>
        <SettingsBlock title={ty('loggedTitle')} description={ty('loggedHint')}>
          <ToggleRow title={ty('createContacts')} hint={ty('createContactsHint')} checked={all((c) => c.contact_auto_creation !== 'none')} disabled={chs.length === 0} onChange={(on) => patchAll.mutate({ contactAutoCreation: on ? 'sent_and_received' : 'none' })} />
          <ToggleRow title={t('excludePersonal')} hint={ty('excludePersonalHint')} checked={all((c) => c.exclude_non_professional)} disabled={chs.length === 0} onChange={(on) => patchAll.mutate({ excludeNonProfessional: on })} />
          <ToggleRow title={t('excludeBulk')} hint={ty('excludeBulkHint')} checked={all((c) => c.exclude_bulk)} disabled={chs.length === 0} onChange={(on) => patchAll.mutate({ excludeBulk: on })} />
        </SettingsBlock>
        <SettingsBlock title={ty('neverLog')} description={ty('neverLogHint')}>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {blocks.data?.map((b) => (
              <li key={b.id} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-seg-track pl-3 pr-2 text-[13px]">
                {b.value}
                <button type="button" aria-label={`${t('unblock')} ${b.value}`} onClick={() => delBlock.mutate(b.id)} className="flex size-4 items-center justify-center rounded-full text-slate outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"><CloseIcon size={10} /></button>
              </li>
            ))}
          </ul>
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (isBlockEntry(blockValue)) addBlock.mutate(undefined); }}>
            <Labelled label={ty('addAddress')} className="flex-1" error={blockValue.trim() !== '' && !isBlockEntry(blockValue) ? t('blockInvalid') : undefined}>{(id) => <YouInput id={id} placeholder={t('blockPlaceholder')} value={blockValue} onChange={(e) => setBlockValue(e.target.value)} />}</Labelled>
            <button type="submit" className={relFieldBtn} disabled={!isBlockEntry(blockValue) || addBlock.isPending}>{ty('add')}</button>
          </form>
        </SettingsBlock>
      </SettingsCard>
    </SettingsPage>
  );
}
