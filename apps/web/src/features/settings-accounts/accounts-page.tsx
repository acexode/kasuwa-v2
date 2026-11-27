'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Field, Input, Select, Skeleton, Switch, Tag } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { useAction, useList } from '@/features/email/hooks';
import { BreadcrumbSlot } from '@/shell/page-chrome';

type Account = { id: string; provider: string; handle: string; scope: 'user' | 'tenant'; auth_failed_at: string | null };
type Channel = {
  id: string; connected_account_id: string; handle: string; visibility: string; contact_auto_creation: string; exclude_non_professional: boolean; exclude_groups: boolean;
  exclude_bulk: boolean; folder_policy: string; writeback_enabled: boolean; is_sync_enabled: boolean; sync_stage: string; sync_error: string | null; last_synced_at: string | null;
};
type Folder = { id: string; name: string; is_synced: boolean };
type Block = { id: string; kind: string; value: string };

function ChannelCard({ ch }: { ch: Channel }) {
  const t = useTranslations('accounts');
  const [showFolders, setShowFolders] = useState(false);
  const folders = useList<Folder>(`/message-channels/${ch.id}/folders`);
  const patch = useAction((p: Record<string, unknown>) => api.patch(`/message-channels/${ch.id}`, p));
  const sync = useAction(() => api.post(`/message-channels/${ch.id}/sync`), { success: t('synced') });
  const folder = useAction((v: { id: string; isSynced: boolean }) => api.patch(`/message-channels/${ch.id}/folders/${v.id}`, { isSynced: v.isSynced }));
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3">
      <div className="flex items-center gap-2">
        <Tag color={ch.sync_stage === 'failed' ? 'red' : ch.sync_stage === 'idle' ? 'green' : 'gray'}>{t(`stage.${ch.sync_stage}`)}</Tag>
        {ch.sync_error && <span className="text-sm text-danger">{ch.sync_error}</span>}
        <Button size="sm" className="ml-auto" loading={sync.isPending} onClick={() => sync.mutate(undefined)}>{t('syncNow')}</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('visibility')} hint={t('visibilityHint')}>
          {(id) => <Select id={id} value={ch.visibility} onValueChange={(v) => patch.mutate({ visibility: v })} options={['metadata', 'subject', 'share_everything'].map((v) => ({ value: v, label: t(`vis.${v}`) }))} />}
        </Field>
        <Field label={t('contactPolicy')}>
          {(id) => <Select id={id} value={ch.contact_auto_creation} onValueChange={(v) => patch.mutate({ contactAutoCreation: v })} options={['sent_and_received', 'sent', 'none'].map((v) => ({ value: v, label: t(`policy.${v}`) }))} />}
        </Field>
        <Field label={t('folderPolicy')}>
          {(id) => <Select id={id} value={ch.folder_policy} onValueChange={(v) => patch.mutate({ folderPolicy: v })} options={['all', 'selected'].map((v) => ({ value: v, label: t(`folders.${v}`) }))} />}
        </Field>
      </div>
      <Switch checked={ch.exclude_non_professional} onCheckedChange={(v) => patch.mutate({ excludeNonProfessional: v })} label={t('excludePersonal')} />
      <Switch checked={ch.exclude_groups} onCheckedChange={(v) => patch.mutate({ excludeGroups: v })} label={t('excludeGroups')} />
      <Switch checked={ch.exclude_bulk} onCheckedChange={(v) => patch.mutate({ excludeBulk: v })} label={t('excludeBulk')} />
      <Switch checked={ch.writeback_enabled} onCheckedChange={(v) => patch.mutate({ writebackEnabled: v })} label={t('writeback')} />
      <Switch checked={ch.is_sync_enabled} onCheckedChange={(v) => patch.mutate({ isSyncEnabled: v })} label={t('syncEnabled')} />
      {ch.folder_policy === 'selected' && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setShowFolders(!showFolders)}>{t('chooseFolders')}</Button>
          {showFolders && (
            <ul className="mt-2 flex flex-col gap-1">
              {folders.data?.map((f) => <li key={f.id}><Switch checked={f.is_synced} onCheckedChange={(v) => folder.mutate({ id: f.id, isSynced: v })} label={f.name} /></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function ConnectImap() {
  const t = useTranslations('accounts');
  const [f, setF] = useState({ imapHost: '', imapPort: '993', smtpHost: '', smtpPort: '465', user: '', pass: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const params = () => ({
    imap: { host: f.imapHost, port: Number(f.imapPort), secure: Number(f.imapPort) === 993, user: f.user, pass: f.pass },
    smtp: { host: f.smtpHost, port: Number(f.smtpPort), secure: Number(f.smtpPort) === 465, user: f.user, pass: f.pass },
  });
  const test = useAction(() => api.post<{ data: { ok: boolean; error?: string; folders?: number } }>('/connected-accounts/imap/test', { params: params() }), { onDone: () => undefined });
  const connect = useAction(() => api.post('/connected-accounts/imap', { params: params() }), { success: t('connected') });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{t('imapTitle')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('imapHost')}>{(id) => <Input id={id} value={f.imapHost} onChange={set('imapHost')} />}</Field>
        <Field label={t('imapPort')}>{(id) => <Input id={id} value={f.imapPort} onChange={set('imapPort')} inputMode="numeric" />}</Field>
        <Field label={t('smtpHost')}>{(id) => <Input id={id} value={f.smtpHost} onChange={set('smtpHost')} />}</Field>
        <Field label={t('smtpPort')}>{(id) => <Input id={id} value={f.smtpPort} onChange={set('smtpPort')} inputMode="numeric" />}</Field>
        <Field label={t('username')}>{(id) => <Input id={id} value={f.user} onChange={set('user')} autoComplete="off" />}</Field>
        <Field label={t('password')}>{(id) => <Input id={id} type="password" value={f.pass} onChange={set('pass')} autoComplete="new-password" />}</Field>
      </div>
      {test.data && (
        <p role="status" className={test.data.data.ok ? 'text-success' : 'text-danger'}>
          {test.data.data.ok ? t('testOk', { count: test.data.data.folders ?? 0 }) : (test.data.data.error ?? t('testFailed'))}
        </p>
      )}
      <div className="flex gap-2">
        <Button loading={test.isPending} onClick={() => test.mutate(undefined)}>{t('testConnection')}</Button>
        <Button variant="primary" loading={connect.isPending} onClick={() => connect.mutate(undefined)}>{t('connect')}</Button>
      </div>
    </Card>
  );
}

export function AccountsPage() {
  const t = useTranslations('accounts');
  const accounts = useList<Account>('/connected-accounts');
  const channels = useList<Channel>('/message-channels');
  const blocks = useList<Block>('/email-blocklist');
  const [blockValue, setBlockValue] = useState('');
  const remove = useAction((id: string) => api.delete(`/connected-accounts/${id}`), { success: t('removed') });
  const addBlock = useAction(() => api.post('/email-blocklist', { value: blockValue }), { success: t('blocked'), onDone: () => setBlockValue('') });
  const delBlock = useAction((id: string) => api.delete(`/email-blocklist/${id}`));
  const oauth = async (provider: 'google' | 'microsoft') => {
    const r = await api.get<{ data: { url: string } }>(`/connected-accounts/oauth/${provider}/start`, { query: { capabilities: 'mail,calendar' } });
    window.location.href = r.data.url;
  };
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <Card className="flex flex-wrap items-center gap-2">
        <span className="text-base text-fg-muted">{t('connectWith')}</span>
        <Button onClick={() => void oauth('google')}>Google</Button>
        <Button onClick={() => void oauth('microsoft')}>Microsoft</Button>
      </Card>
      <ConnectImap />
      {accounts.isLoading ? <Skeleton className="h-24" /> : accounts.data?.map((a) => (
        <Card key={a.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <strong>{a.handle}</strong>
            <Tag color="blue">{a.provider}</Tag>
            {a.scope === 'tenant' && <Tag color="purple">{t('shared')}</Tag>}
            {a.auth_failed_at && <Tag color="red">{t('reconnect')}</Tag>}
            <Button size="sm" variant="danger" className="ml-auto" onClick={() => remove.mutate(a.id)}>{t('disconnect')}</Button>
          </div>
          {channels.data?.filter((c) => c.connected_account_id === a.id).map((c) => <ChannelCard key={c.id} ch={c} />)}
        </Card>
      ))}
      <Card className="flex flex-col gap-3">
        <h2 className="text-md font-semibold">{t('blocklist')}</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (blockValue) addBlock.mutate(undefined); }}>
          <Input aria-label={t('blockPlaceholder')} placeholder={t('blockPlaceholder')} value={blockValue} onChange={(e) => setBlockValue(e.target.value)} />
          <Button type="submit" loading={addBlock.isPending}>{t('block')}</Button>
        </form>
        <ul className="flex flex-wrap gap-1">
          {blocks.data?.map((b) => <li key={b.id}><Tag onRemove={() => delBlock.mutate(b.id)} removeLabel={t('unblock')}>{b.value}</Tag></li>)}
        </ul>
      </Card>
    </div>
  );
}
