'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDownIcon, OfflineIcon, OpportunitiesIcon, SearchIcon, Skeleton, cn } from '@kasuwa/ui';
import { getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { useOnline } from '@/features/offline/offline-api';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { openProgrammeSwitcher, useCurrentProgramme } from '@/shell/programme-switcher';
import { useShortcut } from '@/shell/shortcuts';
import {
  inboxApi, useConversations, useInboxAction, useInboxStream, usePanel,
  type Conversation, type Viewer,
} from './api';
import { CallMode } from '@/features/telephony/call-mode';
import { useScreenPops } from '@/features/telephony/screen-pop';
import { Thread } from './thread';
import { CHANNEL_ICON, Eyebrow, Kbd, clock, initials, useNow } from './parts';
import { minutesUntil, moveSelection, selectionAfterRemoval } from './keyboard';

type Tab = 'mine' | 'unassigned' | 'team' | 'all';
const CHANNELS = ['WHATSAPP', 'SMS', 'EMAIL', 'WEBCHAT', 'USSD', 'VOICE'] as const;

type Risk = 'ok' | 'risk' | 'breached';
const riskOf = (c: Conversation): Risk => {
  if (c.slaBreached) return 'breached';
  const due = minutesUntil(c.firstResponseDueAt ?? c.nextResponseDueAt, new Date());
  return due !== null && due < 5 ? 'risk' : 'ok';
};

function Row({ c, selected, now, onSelect }: { c: Conversation; selected: boolean; now: number; onSelect: () => void }) {
  const t = useTranslations('inbox');
  const Chan = CHANNEL_ICON[c.channel] ?? CHANNEL_ICON.WEBCHAT!;
  const name = c.personName ?? c.contactAddress ?? c.subject;
  const waiting = c.lastMessageAt ? clock(now - new Date(c.lastMessageAt).getTime()) : '';
  const risk = riskOf(c);
  const unread = c.unreadCount > 0;
  return (
    <button
      type="button"
      role="listitem"
      aria-current={selected ? 'true' : undefined}
      aria-label={t('select', { name })}
      onClick={onSelect}
      className={cn(
        'grid h-16 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-b border-divider pl-4 pr-3.5 text-left text-ink',
        selected ? 'bg-jade-tint shadow-[inset_2px_0_0_var(--k-jade)]' : 'hover:bg-surface-sunken',
      )}
    >
      <span title={t(`channel.${c.channel}`)} className="row-span-2 mt-[13px] inline-flex self-start text-slate-strong"><Chan size={16} aria-hidden /></span>
      <span className="mt-2 flex min-w-0 items-center gap-1.5">
        <span className={cn('truncate text-[14px]', unread || selected ? 'font-semibold' : 'font-medium')}>{name}</span>
      </span>
      <span className="mt-2 flex items-center justify-end gap-1.5">
        {waiting && (
          <span
            role="timer"
            aria-label={`${risk === 'ok' ? t('waiting') : risk === 'risk' ? t('atRiskLabel') : t('breachedLabel')} ${waiting}`}
            className={cn(
              'font-mono text-[12px] font-medium tabular-nums',
              risk === 'ok' ? 'text-slate-strong' : cn('rounded-[4px] px-[5px]', risk === 'risk' ? 'bg-champagne-tint text-champagne-text' : 'bg-status-critical-tint text-status-critical-text'),
            )}
          >
            {waiting}
          </span>
        )}
      </span>
      <span className="mb-2 truncate text-[13px] text-slate">{c.lastMessagePreview}</span>
      <span className="mb-2 flex items-center justify-end gap-1.5">{unread ? <span aria-label={t('unread')} className="size-[7px] rounded-full bg-jade" /> : <span className="w-[7px]" />}</span>
    </button>
  );
}

function ContactPanel({ id }: { id: string }) {
  const t = useTranslations('inbox');
  const f = useFormat();
  const panel = usePanel(id);
  const p = panel.data;
  if (panel.isLoading) return <Skeleton className="m-3 h-32" />;
  const person = p?.person;
  const name = person ? [person.firstName, person.lastName].filter(Boolean).join(' ') : (p?.address ?? '');
  const facts: [string, string | null | undefined][] = [
    [t('panel.line'), person?.phone ?? p?.address],
    [t('panel.email'), person?.email],
    [t('panel.company'), person?.company?.name],
    [t('panel.role'), person?.jobTitle],
  ];
  const sub = [person?.jobTitle, person?.company?.name].filter(Boolean).join(' · ');
  const section = 'flex flex-col gap-1.5 border-b border-divider px-4 py-3';
  return (
    <aside className="flex min-h-0 flex-col overflow-auto border-l border-ring bg-surface" aria-label={t('panel.title')}>
      <div className="flex flex-col gap-1.5 border-b border-divider px-4 pb-3 pt-3.5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-9 flex-none items-center justify-center rounded-full bg-status-offline-tint text-[12px] font-bold text-slate-strong">{initials(name || '?')}</span>
          <div className="flex min-w-0 flex-col">
            {person ? <a className="truncate text-[15px] font-semibold text-ink no-underline" href={`/${getTenant()}/objects/person/${person.id}`}>{name}</a> : <span className="truncate text-[15px] font-semibold">{t('panel.unknown', { address: p?.address ?? '' })}</span>}
            {sub && <span className="text-[12.5px] text-slate">{sub}</span>}
          </div>
        </div>
      </div>
      <section className={section}>
        <Eyebrow>{t('panel.keyFacts')}</Eyebrow>
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 text-[13px] leading-[1.5]"><span className="text-slate">{k}</span><span className="min-w-0 break-words tabular-nums">{v}</span></div>
        ))}
      </section>
      {(p?.openDeals.length ?? 0) > 0 && (
        <section className={section}>
          <Eyebrow>{t('panel.open')}</Eyebrow>
          {p!.openDeals.map((d) => (
            <div key={d.id} className="flex min-h-[26px] items-center gap-2 text-[13px]">
              <OpportunitiesIcon size={14} aria-hidden className="text-slate-strong" />
              <span className="min-w-0 flex-1 truncate">{d.name}</span>
              <span className="whitespace-nowrap text-[12px] text-slate">{d.stage}</span>
            </div>
          ))}
        </section>
      )}
      {(p?.otherConversations.length ?? 0) > 0 && (
        <section className={section}>
          <Eyebrow>{t('panel.last3')}</Eyebrow>
          {p!.otherConversations.slice(0, 3).map((o) => {
            const Ic = CHANNEL_ICON[o.channel] ?? CHANNEL_ICON.WEBCHAT!;
            return (
              <div key={o.id} className="flex min-h-[26px] items-center gap-2 text-[13px]">
                <Ic size={14} aria-hidden className="text-slate-strong" />
                <span className="min-w-0 flex-1 truncate">{t(`channel.${o.channel}`)} · {o.lastMessagePreview}</span>
                <span className="whitespace-nowrap text-[12px] text-slate">{o.lastMessageAt ? f.relative(o.lastMessageAt) : ''}</span>
              </div>
            );
          })}
        </section>
      )}
    </aside>
  );
}

export function InboxPage() {
  const t = useTranslations('inbox');
  const [tab, setTab] = useState<Tab>('mine');
  const [off, setOff] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [presence, setPresence] = useState<Record<string, Viewer[]>>({});
  const { state } = useAuth();
  const tenant = getTenant();
  const myMemberId = state.me?.memberships.find((m) => m.slug === tenant)?.memberId;
  const online = useOnline();
  const now = useNow();
  const [pop, closePop] = useScreenPops();
  const { current: programme } = useCurrentProgramme(tenant ?? '', !!tenant);
  const mine = useConversations('mine', 'OPEN', '');
  const unassigned = useConversations('unassigned', 'OPEN', '');
  const all = useConversations('all', 'OPEN', '');
  const source = tab === 'mine' ? mine : tab === 'unassigned' ? unassigned : all;
  const team = useMemo(() => (all.data ?? []).filter((c) => c.assigneeId && c.assigneeId !== myMemberId), [all.data, myMemberId]);
  const rows = useMemo(() => {
    const list = tab === 'team' ? team : (source.data ?? []);
    return list
      .filter((c) => !off.has(c.channel))
      .sort((a, b) => new Date(a.lastMessageAt ?? 0).getTime() - new Date(b.lastMessageAt ?? 0).getTime());
  }, [tab, team, source.data, off]);
  const ids = useMemo(() => rows.map((c) => c.id), [rows]);
  const onPresence = useCallback((cid: string, v: Viewer[]) => setPresence((p) => ({ ...p, [cid]: v })), []);
  useInboxStream(onPresence);

  // Tell colleagues which thread we are looking at; heartbeat keeps the entry fresh and `left` clears it.
  useEffect(() => {
    if (!selected) return;
    const id = selected;
    void inboxApi.presence(id, 'viewing').catch(() => undefined);
    const beat = setInterval(() => void inboxApi.presence(id, 'viewing').catch(() => undefined), 10_000);
    return () => { clearInterval(beat); void inboxApi.presence(id, 'left').catch(() => undefined); };
  }, [selected]);

  const afterClose = useCallback((id: string) => setSelected(selectionAfterRemoval(ids, id)), [ids]);
  const done = useInboxAction((id: string) => inboxApi.status(id, 'DONE'));
  useShortcut('j', () => setSelected((s) => moveSelection(ids, s, 1)), { description: t('keys.next'), scope: 'global' });
  useShortcut('k', () => setSelected((s) => moveSelection(ids, s, -1)), { description: t('keys.prev'), scope: 'global' });
  useShortcut('e', () => { if (selected) { const id = selected; done.mutate(id, { onSuccess: () => afterClose(id) }); } }, { description: t('keys.done'), scope: 'global' });

  const atRisk = rows.filter((c) => riskOf(c) !== 'ok').length;
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'mine', label: t('tabs.mine'), count: mine.data?.length },
    { id: 'unassigned', label: t('tabs.unassigned'), count: unassigned.data?.length },
    { id: 'team', label: t('tabs.team') },
    { id: 'all', label: t('tabs.all'), count: all.data?.length },
  ];

  return (
    <div className="flex h-[calc(100vh-3rem)] min-h-0 flex-col bg-surface">
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      {!online && (
        <div role="status" className="flex items-center gap-2 border-b border-divider bg-champagne-tint px-4 py-2 text-[12.5px]">
          <OfflineIcon size={14} aria-hidden className="text-champagne-text" />
          <span className="font-semibold text-champagne-text">{t('offline.title')}</span>
          <span className="text-slate-strong">{t('offline.body')}</span>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-[340px_minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)_320px]">
        <section aria-label={t('list')} className="flex min-h-0 flex-col overflow-hidden border-r border-ring">
          <div className="flex h-9 items-center gap-2 border-b border-divider pl-4 pr-3.5 text-[12.5px] text-slate-strong">
            <SearchIcon size={14} aria-hidden className="text-slate" />
            <span>{t('programme')}</span>
            {programme && <strong className="font-semibold text-ink">{programme.name}</strong>}
            <button type="button" onClick={openProgrammeSwitcher} className="ml-auto" aria-label={t('switchProgramme')}><Kbd>⌘O</Kbd></button>
          </div>
          <div className="flex flex-col gap-2.5 border-b border-divider py-3 pl-4 pr-3.5">
            <div role="tablist" className="flex gap-0.5 rounded-[9px] bg-seg-track p-0.5">
              {tabs.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === x.id}
                  onClick={() => setTab(x.id)}
                  className={cn('inline-flex h-7 flex-1 items-center justify-center gap-[5px] rounded-[7px] text-[13px]', tab === x.id ? 'bg-surface font-semibold text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08),0_0_0_1px_rgb(16_24_40/0.04)]' : 'font-medium text-slate-strong')}
                >
                  {x.label}{x.count !== undefined && <span className="font-normal tabular-nums text-slate">{x.count}</span>}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {CHANNELS.map((ch) => {
                const Ic = CHANNEL_ICON[ch]!;
                const on = !off.has(ch);
                return (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={on}
                    aria-label={t(`channel.${ch}`)}
                    title={t(`channel.${ch}`)}
                    onClick={() => setOff((s) => { const n = new Set(s); if (on) n.add(ch); else n.delete(ch); return n; })}
                    className={cn('flex h-7 w-[30px] items-center justify-center rounded-[7px]', on ? 'bg-surface text-ink shadow-[inset_0_0_0_1px_var(--k-ring-control)]' : 'text-text-disabled')}
                  >
                    <Ic size={16} aria-hidden />
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[12.5px] text-slate-strong">
              <span>{t('waitingCount', { count: rows.length })}{atRisk > 0 && <> · <span className="font-semibold text-champagne-text">{t('atRiskCount', { count: atRisk })}</span></>}</span>
              <span className="inline-flex h-6 items-center gap-1 px-1">{t('sort')}<ChevronDownIcon size={12} aria-hidden /></span>
            </div>
          </div>
          {!online && (
            <div className="border-b border-divider px-4 py-2 text-[12.5px]"><strong className="font-semibold">{t('offline.cached')}</strong> <span className="text-slate">{t('offline.estimates')}</span></div>
          )}
          <div role="list" className="flex min-h-0 flex-col overflow-auto">
            {source.isLoading ? <Skeleton className="m-3 h-20" /> : rows.length === 0 ? <p className="p-6 text-center text-[13px] text-slate">{t('empty')}</p>
              : rows.map((c) => <Row key={c.id} c={c} now={now} selected={selected === c.id} onSelect={() => setSelected(c.id)} />)}
          </div>
          <div className="mt-auto flex gap-3 whitespace-nowrap border-t border-divider px-4 py-2.5 text-[12px] text-slate">
            <span><Kbd>J</Kbd> <Kbd>K</Kbd> {t('hint.move')}</span>
            <span><Kbd>↵</Kbd> {t('hint.open')}</span>
            <span><Kbd>E</Kbd> {t('hint.resolve')}</span>
            <span><Kbd>/</Kbd> {t('hint.search')}</span>
          </div>
        </section>
        {pop ? (
          <CallMode pop={pop} onEnded={closePop} />
        ) : selected ? (
          <>
            <Thread id={selected} viewers={(presence[selected] ?? []).filter((v) => v.memberId !== myMemberId)} onClosed={afterClose} />
            <div className="hidden min-h-0 lg:flex lg:flex-col"><ContactPanel id={selected} /></div>
          </>
        ) : <div className="flex items-center justify-center text-slate">{t('pick')}</div>}
      </div>
    </div>
  );
}
