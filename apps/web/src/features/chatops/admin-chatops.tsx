'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { PlusIcon, Sheet, Skeleton, Switch } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { isHttpUrl } from '@/lib/validate';
import { useConfirm } from '@/shell/confirm';
import { relRowBtn, Surface } from '@/features/relay/relay-ui';
import { btnPrimary32, CardHead, MoreMenu, shortDate, StatusDot } from '@/features/channels/ch-ui';
import { SettingsPage } from '@/features/settings/chrome';
import { LetterMark } from '@/features/settings/integrations/intg-ui';
import { Labelled, YouInput } from '@/features/settings/you-ui';
import { useAdminAction, useAdminList } from '../portal/admin-hooks';

type Install = { id: string; provider: 'slack' | 'teams' | 'log'; teamName: string | null; externalTeamId: string; defaultChannel: string | null; createdAt?: string };
type Route = { eventType: string; channel: string };
type Msg = { id: string; eventType: string; channel: string | null; status: string; error: string | null; createdAt: string };
type Link = { id: string; provider: string; teamName: string | null; createdAt?: string };
const httpsOk = (v: string): boolean => !v.trim() || (/^https:\/\//i.test(v.trim()) && isHttpUrl(v));
const EVENTS = ['assignment', 'mention', 'approval', 'sla.warning', 'sla.breached'] as const;
const COMMANDS = ['search', 'task', 'approve', 'link'] as const;
const COMMAND_TEXT: Record<(typeof COMMANDS)[number], string> = { search: '/kasuwa search acme', task: '/kasuwa task Call Ada', approve: '/kasuwa approve <id>', link: '/kasuwa link' };

/** One row per event: the switch is on when a route exists; the channel is what the alert is posted to. */
function Routes({ install }: { install: Install }) {
  const t = useTranslations('chatops.routes');
  const ti = useTranslations('intg.chat');
  const q = useAdminList<(Route & { enabled: boolean })[]>('chatops', `/chatops/installs/${install.id}/routes`);
  const save = useAdminAction('chatops', (routes: Route[]) => api.put(`/chatops/installs/${install.id}/routes`, routes), { success: t('saved') });
  const [typed, setTyped] = useState<Record<string, string>>({});
  const current: Route[] = (q.data ?? []).map((r) => ({ eventType: r.eventType, channel: r.channel }));
  if (q.isLoading) return <Skeleton className="m-6 h-24" />;
  return (
    <div role="list" aria-label={ti('rulesFor', { name: install.teamName ?? install.externalTeamId })} className="flex flex-col border-t border-ring px-6">
      {EVENTS.map((e) => {
        const route = current.find((r) => r.eventType === e);
        const channel = route?.channel ?? typed[e] ?? install.defaultChannel ?? '';
        return (
          <div key={e} role="listitem" className="grid min-h-[52px] grid-cols-[minmax(0,1fr)_minmax(0,220px)_44px] items-center gap-4 border-b border-divider last:border-b-0 max-sm:grid-cols-[minmax(0,1fr)_44px]">
            <span className="text-[14px]">{t(`events.${e}`)}</span>
            <YouInput aria-label={ti('channelOf', { event: t(`events.${e}`) })} className="!h-8 font-mono !text-[13px] max-sm:col-span-2 max-sm:order-last" value={channel} placeholder={install.provider === 'slack' ? '#channel' : t('channel')}
              onChange={(ev) => setTyped({ ...typed, [e]: ev.target.value })}
              onBlur={() => { if (route && channel && channel !== route.channel) save.mutate(current.map((r) => (r.eventType === e ? { eventType: e, channel } : r))); }} />
            <Switch aria-label={t(`events.${e}`)} checked={!!route} disabled={!route && !channel}
              onCheckedChange={(on) => save.mutate(on ? [...current, { eventType: e, channel }] : current.filter((r) => r.eventType !== e))} />
          </div>
        );
      })}
    </div>
  );
}

function TeamsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('chatops.admin');
  const ti = useTranslations('intg.chat');
  const [f, setF] = useState({ externalTeamId: '', teamName: '', webhookUrl: '', securityToken: '' });
  const add = useAdminAction('chatops', () => api.post('/chatops/installs', { provider: 'teams', externalTeamId: f.externalTeamId, teamName: f.teamName || undefined, secrets: { webhookUrl: f.webhookUrl, securityToken: f.securityToken || undefined } }), { success: t('teamsAdded'), onDone: () => { setF({ externalTeamId: '', teamName: '', webhookUrl: '', securityToken: '' }); onOpenChange(false); } });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={ti('teamsTitle')} subtitle={ti('teamsHint')} closeLabel={ti('close')} className="!max-w-[480px]"
      footer={<><button type="button" className={relRowBtn} onClick={() => onOpenChange(false)}>{ti('cancel')}</button><button type="button" className={`${btnPrimary32} !h-9`} disabled={!f.externalTeamId.trim() || !f.webhookUrl || !httpsOk(f.webhookUrl) || add.isPending} onClick={() => add.mutate(undefined)}>{t('addTeams')}</button></>}>
      <div className="flex flex-col gap-5 p-6">
        <Labelled label={t('teamsId')}>{(id) => <YouInput id={id} value={f.externalTeamId} onChange={(e) => setF({ ...f, externalTeamId: e.target.value })} />}</Labelled>
        <Labelled label={t('teamsName')}>{(id) => <YouInput id={id} value={f.teamName} onChange={(e) => setF({ ...f, teamName: e.target.value })} />}</Labelled>
        <Labelled label={t('webhook')} hint={t('webhookHint')} error={httpsOk(f.webhookUrl) ? undefined : ti('badUrl')}>{(id) => <YouInput id={id} type="url" value={f.webhookUrl} onChange={(e) => setF({ ...f, webhookUrl: e.target.value })} />}</Labelled>
        <Labelled label={t('securityToken')} hint={t('securityHint')}>{(id) => <YouInput id={id} type="password" autoComplete="off" value={f.securityToken} onChange={(e) => setF({ ...f, securityToken: e.target.value })} />}</Labelled>
      </div>
    </Sheet>
  );
}

/** Settings → Chat integrations: connected Slack and Teams workspaces, what each posts where, and the member's own chat link. */
export function ChatOpsAdminPage() {
  const t = useTranslations('chatops.admin');
  const ti = useTranslations('intg.chat');
  const locale = useLocale();
  const installs = useAdminList<Install[]>('chatops', '/chatops/installs');
  const links = useAdminList<Link[]>('chatops', '/chatops/links');
  const log = useAdminList<Msg[]>('chatops', '/chatops/messages');
  const [teams, setTeams] = useState(false);
  const [code, setCode] = useState('');
  const slack = useAdminAction('chatops', async () => (await api.get<{ data: { url: string } }>('/chatops/slack/install-url')).data.url, { onDone: (url) => { window.location.href = url; } });
  const revoke = useAdminAction('chatops', (id: string) => api.delete(`/chatops/installs/${id}`));
  const test = useAdminAction('chatops', (id: string) => api.post(`/chatops/installs/${id}/test`), { success: t('testSent') });
  const confirm = useAdminAction('chatops', () => api.post('/chatops/links/confirm', { code }), { success: t('linked'), onDone: () => setCode('') });
  const unlink = useAdminAction('chatops', (id: string) => api.delete(`/chatops/links/${id}`));
  const confirmAsk = useConfirm();
  const list = installs.data ?? [];
  const hasTeams = list.some((i) => i.provider === 'teams');
  const failed = (log.data ?? []).filter((m) => m.status === 'failed').length;
  return (
    <SettingsPage wide title={t('title')} description={ti('description')}
      actions={<button type="button" className={`${btnPrimary32} !h-9`} disabled={slack.isPending} onClick={() => slack.mutate(undefined)}><PlusIcon size={16} />{t('addSlack')}</button>}
      aside={
        <>
          <Surface className="flex flex-col gap-3 p-5">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ti('account')}</span>
            {links.data?.length ? links.data.map((l) => (
              <div key={l.id} className="flex items-center gap-3">
                <LetterMark name={l.provider} size={32} />
                <span className="flex min-w-0 flex-1 flex-col"><span className="truncate text-[14px] font-semibold">{l.teamName ?? l.provider}</span><span className="truncate text-[12px] text-slate">{ti('linkedVia', { provider: l.provider === 'teams' ? 'Teams' : 'Slack', date: shortDate(l.createdAt, locale) })}</span></span>
                <button type="button" className="border-0 bg-transparent px-2 text-md font-medium text-slate-strong hover:underline" onClick={async () => { if (await confirmAsk({ title: ti('unlinkTitle'), description: ti('unlinkBody'), danger: true })) unlink.mutate(l.id); }}>{t('unlink')}</button>
              </div>
            )) : <span className="text-[13px] leading-normal text-slate">{t('linkHint')}</span>}
            <div className="flex items-end gap-2">
              <Labelled label={t('code')} className="flex-1">{(id) => <YouInput id={id} className="!h-9 font-mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />}</Labelled>
              <button type="button" className={relRowBtn} disabled={code.length < 4 || confirm.isPending} onClick={() => confirm.mutate(undefined)}>{t('link')}</button>
            </div>
          </Surface>
          <Surface className="flex flex-col gap-3 p-5">
            <span className="text-[12px] font-semibold tracking-[0.06em] text-slate uppercase">{ti('commands')}</span>
            {COMMANDS.map((c) => (
              <span key={c} className="flex flex-col gap-0.5"><code className="font-mono text-[13px] font-semibold">{COMMAND_TEXT[c]}</code><span className="text-[12px] text-slate">{ti(`command.${c}`)}</span></span>
            ))}
          </Surface>
        </>
      }
    >
      {installs.isLoading ? <Skeleton className="h-40 w-full" /> : null}
      {!installs.isLoading && list.length === 0 ? <Surface className="p-6"><span className="text-[14px] text-slate-strong">{t('none')}</span></Surface> : null}
      {list.map((i) => {
        const name = i.teamName ?? i.externalTeamId;
        return (
          <Surface key={i.id} className="flex flex-col">
            <div className="px-6 py-5">
              <div className="flex items-start gap-3">
                <LetterMark name={i.provider === 'teams' ? 'T' : '#'} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-2.5 text-lg font-semibold">{i.provider === 'teams' ? 'Microsoft Teams' : 'Slack'} · {name}<StatusDot tone={failed > 0 ? 'attention' : 'ok'}>{failed > 0 ? ti('needsAttention') : ti('working')}</StatusDot></span>
                  <span className="truncate text-[13px] text-slate">{ti('added', { date: shortDate(i.createdAt, locale) })}</span>
                </div>
                <button type="button" className={relRowBtn} onClick={() => test.mutate(i.id)}>{t('test')}</button>
                <MoreMenu label={ti('actions')} items={[{ label: t('remove'), danger: true, onSelect: async () => { if (await confirmAsk({ title: ti('removeTitle', { name }), description: ti('removeBody'), danger: true })) revoke.mutate(i.id); } }]} />
              </div>
            </div>
            <Routes install={i} />
          </Surface>
        );
      })}
      {!hasTeams && (
        <Surface className="px-6 py-5">
          <CardHead title={<span className="flex items-center gap-3"><LetterMark name="T" />Microsoft Teams</span>} hint={ti('teamsPitch')} actions={<button type="button" className={relRowBtn} onClick={() => setTeams(true)}>{ti('connectTeams')}</button>} />
        </Surface>
      )}
      <TeamsSheet open={teams} onOpenChange={setTeams} />
      {log.data && log.data.length > 0 ? (
        <Surface className="flex flex-col gap-2 p-6">
          <CardHead title={t('log')} />
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {log.data.slice(0, 8).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 text-[13px]">
                <StatusDot tone={m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : 'off'}>{m.status}</StatusDot>
                <span className="font-mono">{m.eventType}</span>
                <span className="font-mono text-slate">{m.channel}</span>
                {m.error ? <span className="text-status-critical-text">{m.error}</span> : null}
                <span className="ml-auto text-slate">{shortDate(m.createdAt, locale)}</span>
              </li>
            ))}
          </ul>
        </Surface>
      ) : null}
    </SettingsPage>
  );
}
