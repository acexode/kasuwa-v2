'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PlusIcon, Skeleton, WarningIcon } from '@kasuwa/ui';
import { useList } from '@/features/email/hooks';
import { useGet } from '@/features/telephony/hooks';
import { Surface, StatCards, relPrimary, type StatItem } from '@/features/relay/relay-ui';
import { ConnectChannelSheet } from '@/features/channels/connect-sheet';
import { btnPrimary32, btnSecondary32, ChannelMark, CardHead, Fact, fmt, NoteBar, StatusDot, timeAgo, type Tone } from '@/features/channels/ch-ui';
import { useAccounts, useOverview, useSendingHealth, useSummary, useTemplates, type Account, type ChannelOverview } from '@/features/channels/ch-data';
import { SettingsPage } from '../chrome';

type Conn = { id: string; provider: string; name: string; active: boolean; isDefault: boolean; hasApiToken: boolean; config: Record<string, unknown> };
type AgentRow = { externalAgentId: string; memberId: string | null };
type Policy = { id: string; programmeId: string | null; retentionDays: number | null; legalHold: boolean };

/** Tone and label of a channel on its card, from what the API reports. */
export const toneOf = (s: ChannelOverview['status']): { tone: Tone; key: 'working' | 'attention' | 'paused' | 'notSetUp' } =>
  s === 'active' ? { tone: 'ok', key: 'working' } : s === 'pending' || s === 'failed' ? { tone: 'attention', key: 'attention' } : s === 'disabled' ? { tone: 'off', key: 'paused' } : { tone: 'off', key: 'notSetUp' };

type CardProps = { kind: string; name: string; sub: string; tone: Tone; toneLabel: string; facts: [string, ReactNode][]; action: ReactNode };
function ChannelCard({ kind, name, sub, tone, toneLabel, facts, action }: CardProps) {
  return (
    <section data-testid={`card-${kind}`} className="flex min-w-0 flex-col gap-3.5 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
      <div className="flex items-center gap-3">
        <ChannelMark kind={kind} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-lg font-semibold">{name}</span>
          <span className="truncate text-[12px] text-slate">{sub}</span>
        </span>
        <StatusDot tone={tone}>{toneLabel}</StatusDot>
      </div>
      <div className="flex flex-col gap-2 border-t border-divider pt-3">{facts.map(([l, v]) => <Fact key={l} label={l}>{v}</Fact>)}</div>
      <div className="mt-auto flex gap-2">{action}</div>
    </section>
  );
}

/** Overview of every channel: totals, one card each with its status and facts, and who customers see on the other end. */
export function CommunicationPage() {
  const t = useTranslations('chan.overview');
  const locale = useLocale();
  const { tenant } = useParams<{ tenant: string }>();
  const overview = useOverview();
  const accounts = useAccounts();
  const templates = useTemplates();
  const summary = useSummary();
  const health = useSendingHealth();
  const supp = useList<{ email: string }>('/campaigns/suppressions');
  const conns = useGet<Conn[]>('/telephony/connections');
  const agents = useGet<AgentRow[]>('/telephony/agents');
  const policies = useGet<Policy[]>('/telephony/recording-policies');
  const [connect, setConnect] = useState<{ open: boolean; kind?: string }>({ open: false });
  const href = (p: string) => `/${tenant}/${p}`;

  if (overview.isLoading || accounts.isLoading) return <SettingsPage wide title={t('title')} description={t('description')}><Skeleton className="h-40 w-full" /></SettingsPage>;

  const ov = (k: string) => (overview.data ?? []).find((o) => o.channel.toUpperCase() === k);
  const acct = (k: string): Account | undefined => (accounts.data ?? []).find((a) => a.kind === k && a.status === 'ACTIVE') ?? (accounts.data ?? []).find((a) => a.kind === k);
  const sent = summary.data?.sentThisMonth ?? {};
  const conn = (conns.data ?? []).find((c) => c.isDefault && c.active) ?? (conns.data ?? []).find((c) => c.active);
  const linked = (agents.data ?? []).filter((a) => a.memberId).length;
  const keep = (policies.data ?? []).find((p) => p.programmeId === null) ?? policies.data?.[0];
  const manage = (p: string) => <Link href={href(p)} className={`${btnSecondary32} no-underline`}>{t('manage')}</Link>;
  const setUp = (kind: string) => <button type="button" className={btnSecondary32} onClick={() => setConnect({ open: true, kind })}><PlusIcon size={16} />{t('setUp', { name: t(`names.${kind}`) })}</button>;
  const na = t('notSetUpValue');

  const cards: CardProps[] = [];
  const wa = acct('WHATSAPP'); const waO = toneOf(ov('WHATSAPP')?.status ?? 'not_configured');
  cards.push({
    kind: 'WHATSAPP', name: t('names.WHATSAPP'), sub: wa ? [wa.name, wa.displayPhone ?? wa.identifier].filter(Boolean).join(' · ') : t('sub.WHATSAPP'), tone: waO.tone, toneLabel: t(`status.${waO.key}`),
    facts: [[t('f.quality'), wa ? (wa.qualityRating ?? '—') : na], [t('f.templates'), wa ? String((templates.data ?? []).filter((x) => x.channelAccountId === wa.id && x.status === 'APPROVED').length) : na], [t('f.lastIn'), wa ? timeAgo(summary.data?.lastInbound[wa.id], locale) : na], [t('f.sent'), fmt(sent.WHATSAPP ?? 0, locale)]],
    action: wa ? manage('settings/channels') : setUp('WHATSAPP'),
  });
  const em = ov('EMAIL'); const emO = toneOf(em?.status ?? 'not_configured');
  const dom = em?.items[0];
  const bounce = health.data?.bouncedPct;
  cards.push({
    kind: 'EMAIL', name: t('names.EMAIL'), sub: dom ? (dom.status === 'active' ? dom.name : t('sub.domainPending', { domain: dom.name })) : t('sub.EMAIL'), tone: emO.tone, toneLabel: t(`status.${emO.key}`),
    facts: [[t('f.sendsAs'), dom?.status === 'active' ? dom.name : t('f.sharedSender')], [t('f.bounce'), bounce === null || bounce === undefined ? '—' : `${bounce}%`], [t('f.optedOut'), t('people', { count: supp.data?.length ?? 0 })], [t('f.sentEmails'), fmt(sent.EMAIL ?? 0, locale)]],
    action: dom && dom.status !== 'active' ? <Link href={href('settings/sending-domains')} className={`${btnPrimary32} no-underline`}>{t('finishDns')}</Link> : manage('settings/sending-domains'),
  });
  const sms = acct('SMS'); const smsO = toneOf(ov('SMS')?.status ?? 'not_configured');
  cards.push({
    kind: 'SMS', name: t('names.SMS'), sub: sms ? [sms.identifier ? t('sub.senderId', { id: sms.identifier }) : sms.name, sms.provider].join(' · ') : t('sub.SMS'), tone: smsO.tone, toneLabel: t(`status.${smsO.key}`),
    facts: [[t('f.provider'), sms ? sms.provider : na], [t('f.senderId'), sms?.identifier ?? na], [t('f.lastIn'), sms ? timeAgo(summary.data?.lastInbound[sms.id], locale) : na], [t('f.sentShort'), fmt(sent.SMS ?? 0, locale)]],
    action: sms ? manage('settings/channels') : setUp('SMS'),
  });
  const vO = toneOf(conn ? 'active' : 'not_configured');
  cards.push({
    kind: 'VOICE', name: t('names.VOICE'), sub: conn ? conn.name : t('sub.VOICE'), tone: vO.tone, toneLabel: t(`status.${vO.key}`),
    facts: [[t('f.provider'), conn?.provider ?? na], [t('f.agents'), conn ? t('agentsLinked', { linked, total: agents.data?.length ?? 0 }) : na], [t('f.recording'), keep ? (keep.retentionDays ? t('keptDays', { count: keep.retentionDays }) : t('keptForever')) : na], [t('f.consent'), conn ? (conn.config.enforceConsent ? t('on') : t('off')) : na]],
    action: conn ? manage('settings/telephony') : <Link href={href('settings/telephony')} className={`${btnSecondary32} no-underline`}><PlusIcon size={16} />{t('setUp', { name: t('names.VOICE') })}</Link>,
  });
  const wc = acct('WEBCHAT'); const wcO = toneOf(ov('WEBCHAT')?.status ?? 'not_configured');
  cards.push({
    kind: 'WEBCHAT', name: t('names.WEBCHAT'), sub: wc ? wc.name : t('sub.WEBCHAT'), tone: wcO.tone, toneLabel: t(`status.${wcO.key}`),
    facts: [[t('f.connections'), String((accounts.data ?? []).filter((a) => a.kind === 'WEBCHAT').length)], [t('f.lastIn'), wc ? timeAgo(summary.data?.lastInbound[wc.id], locale) : na], [t('f.chats'), fmt(sent.WEBCHAT ?? 0, locale)]],
    action: wc ? manage('settings/channels') : setUp('WEBCHAT'),
  });
  const us = ov('USSD'); const usO = toneOf(us?.status ?? 'not_configured');
  cards.push({
    kind: 'USSD', name: t('names.USSD'), sub: us?.items[0] ? [us.items[0].name, us.items[0].detail].filter(Boolean).join(' · ') : t('sub.USSD'), tone: usO.tone, toneLabel: t(`status.${usO.key}`),
    facts: us?.items.length ? [[t('f.shortCode'), us.items[0]!.detail ?? '—'], [t('f.menus'), String(us.items.length)]] : [[t('f.shortCode'), t('f.notRequested')], [t('f.worksOn'), t('f.allNetworks')], [t('f.typicalUse'), t('f.ussdUse')]],
    action: us?.items.length ? manage('chatbots') : setUp('USSD'),
  });

  const rows = overview.data ?? [];
  const kinds = ['EMAIL', 'WHATSAPP', 'SMS', 'WEBCHAT', 'USSD'];
  const live = kinds.filter((k) => ov(k)?.status === 'active').length + (conn ? 1 : 0);
  const problem = rows.find((r) => r.status === 'pending' || r.status === 'failed');
  const attention = rows.filter((r) => r.status === 'pending' || r.status === 'failed').length;
  const missing = [...kinds.filter((k) => !ov(k) || ov(k)!.status === 'not_configured'), ...(conn ? [] : ['VOICE'])];
  const sentTotal = Object.values(sent).reduce((a, b) => a + b, 0);
  const stats: StatItem[] = [
    { key: 'connected', label: t('stat.connected'), value: t('stat.of', { n: live, total: 6 }), sub: missing.length ? t('stat.notSetUp', { name: t(`names.${missing[0]}`), count: missing.length }) : t('stat.allSet') },
    { key: 'attention', label: t('stat.attention'), value: attention, sub: problem ? t('stat.problem', { channel: t(`names.${problem.channel.toUpperCase()}`) }) : t('stat.fine'), attention: attention > 0 },
    { key: 'reach', label: t('stat.reach'), value: fmt(summary.data?.reachable ?? 0, locale), sub: t('stat.reachSub') },
    { key: 'sent', label: t('stat.sent'), value: fmt(sentTotal, locale), sub: t('stat.sentSub') },
  ];

  const see: [string, string, string | null][] = [];
  if (wa) see.push([t('names.WHATSAPP'), [wa.name, wa.displayPhone ?? wa.identifier].filter(Boolean).join(' · '), null]);
  if (dom) see.push([t('names.EMAIL'), dom.name, t('see.emailNote')]);
  if (sms?.identifier) see.push([t('names.SMS'), sms.identifier, null]);
  if (conn) see.push([t('see.calls'), conn.name, t('see.callsNote')]);

  return (
    <SettingsPage wide title={t('title')} description={t('description')} actions={<button type="button" className={relPrimary} onClick={() => setConnect({ open: true })}><PlusIcon size={16} />{t('connect')}</button>}>
      {dom && dom.status !== 'active' && (
        <NoteBar icon={<WarningIcon size={16} />} action={<Link href={href('settings/sending-domains')} className={`${btnSecondary32} no-underline`}>{t('finishDns')}</Link>}>{t('domainNote', { domain: dom.name })}</NoteBar>
      )}
      <StatCards items={stats} />
      <div className="grid grid-cols-3 gap-5 max-xl:grid-cols-2 max-md:grid-cols-1">{cards.map((c) => <ChannelCard key={c.kind} {...c} />)}</div>
      {see.length > 0 && (
        <Surface className="flex flex-col gap-1 px-6 py-5">
          <CardHead title={t('see.title')} hint={t('see.hint')} />
          <div className="mt-2 flex flex-col">
            {see.map(([k, v, note]) => (
              <div key={k} className="grid min-h-10 grid-cols-[120px_minmax(0,1fr)_200px] items-center gap-3 border-t border-divider text-[14px] max-md:grid-cols-[96px_minmax(0,1fr)]">
                <span className="text-slate">{k}</span>
                <span className="truncate font-medium">{v}</span>
                <span className="text-[13px] text-slate-strong max-md:hidden">{note}</span>
              </div>
            ))}
          </div>
        </Surface>
      )}
      <ConnectChannelSheet open={connect.open} onOpenChange={(o) => setConnect({ open: o })} initialKind={connect.kind} />
    </SettingsPage>
  );
}
