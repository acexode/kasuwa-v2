'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  AddTaskIcon, Avatar, CalendarIcon, CallIcon, CheckIcon, ClockIcon, cn, ConversationsIcon, ForecastIcon, GroupIcon, LockIcon, LogActivityIcon,
  NeutralIcon, OpportunitiesIcon, PinIcon, SparklesIcon, WarningIcon,
} from '@kasuwa/ui';
import { useRecent } from '@/features/actions/recent';
import type { Task } from '@/features/activities/api';
import { useUpdateTask } from '@/features/activities/api';
import { clock24, daysBetween, fullMoney, initialsOf, pct, stageLabel, timeLeft } from './home-format';
import { NeedsYou, type NeedsActions } from './needs-you';
import { compactMoney, endOfDay, snoozeChoices, type NeedItem } from './today-model';
import { useHomePrefs } from './home-prefs';
import { NoRate } from './no-rate';
import { useAgendaTasks, useHomeFigures } from './today-extra';
import type { TodayData } from './today-data';
import { span, WButton, WChip, Widget, WidgetGrid } from './widget';

const kindIcon = { task: AddTaskIcon, conversation: ConversationsIcon, deal: OpportunitiesIcon } as const;

function NextBestActions({ needs, actions, now }: { needs: NeedItem[]; actions: NeedsActions; now: Date }) {
  const t = useTranslations('home');
  const time = clock24(now);
  const top = needs.slice(0, 3);
  return (
    <Widget icon={SparklesIcon} title={t('dash.next.title')} subtitle={t('dash.next.subtitle', { time })} gap={4} className={span[12]} testId="widget-next">
      {top.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('needs.clear')}</p>
      ) : (
        <div className="flex gap-4 max-xl:flex-col">
          {top.map((item, i) => {
            const Icon = kindIcon[item.kind as keyof typeof kindIcon] ?? AddTaskIcon;
            const tomorrow = snoozeChoices(now, !!item.waiting).find((c) => c.id === 'tomorrow');
            return (
              <div key={item.id} data-testid="next-card" className="flex min-w-0 flex-1 flex-col gap-3 rounded-[12px] bg-surface-sunken p-4 shadow-[inset_0_0_0_1px_var(--k-ring)]">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 flex-none text-slate-strong"><Icon size={16} strokeWidth={2} /></span>
                  <span className="text-[14px] leading-[1.4] font-semibold">{item.title}</span>
                </div>
                <span className="text-[13px] leading-[1.5] text-slate-strong"><span className="font-semibold text-ink">{t('dash.next.why')}</span> {item.reason}</span>
                <div className="mt-auto flex items-center gap-2">
                  {item.action ? (
                    <WButton height={36} variant={i === 0 ? 'primary' : 'secondary'} href={item.action.href}>{t(item.action.labelKey)}</WButton>
                  ) : (
                    <WButton height={36} variant={i === 0 ? 'primary' : 'secondary'} onClick={() => actions.done(item)}>{t('needs.done')}</WButton>
                  )}
                  {tomorrow && <WButton height={36} variant="ghost" onClick={() => actions.snooze(item, tomorrow)}>{t('dash.next.notNow')}</WButton>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <span className="text-[12px] text-slate">{t('dash.next.footnote')}</span>
    </Widget>
  );
}

const agendaIcon = (title: string) =>
  /call|ring|phone/i.test(title) ? CallIcon : /visit|site/i.test(title) ? PinIcon : /meeting|qbr|review|sync/i.test(title) ? GroupIcon : /log|wrap|note/i.test(title) ? LogActivityIcon : AddTaskIcon;

function Agenda({ tenant, now }: { tenant: string; now: Date }) {
  const t = useTranslations('home');
  const locale = useLocale();
  const tasks = useAgendaTasks();
  const update = useUpdateTask();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = endOfDay(now);
  const today: Task[] = (tasks.data ?? [])
    .filter((x) => x.dueAt && new Date(x.dueAt).getTime() >= start && new Date(x.dueAt).getTime() < end)
    .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime());
  const nowIdx = today.findIndex((x) => new Date(x.dueAt!).getTime() > now.getTime());
  const marker = nowIdx === -1 ? today.length : nowIdx;
  const dp = userDateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(now);
  const dateShort = `${dp.find((x) => x.type === 'weekday')?.value} ${dp.find((x) => x.type === 'day')?.value} ${dp.find((x) => x.type === 'month')?.value}`;
  const rows: ReactNode[] = [];
  today.forEach((x, i) => {
    if (i === marker && i > 0) rows.push(<NowLine key="now" label={clock24(now)} />);
    const done = x.status === 'DONE';
    const Icon = agendaIcon(x.title);
    const last = i === today.length - 1 && marker !== today.length;
    rows.push(
      <div key={x.id} className={cn('flex min-h-[52px] items-center gap-3 py-1', !last && 'border-b border-divider')}>
        <span className={cn('w-12 flex-none font-mono text-[13px]', done || new Date(x.dueAt!).getTime() < now.getTime() ? 'text-slate' : 'text-ink')}>{clock24(new Date(x.dueAt!))}</span>
        <span className="flex-none text-slate"><Icon size={16} strokeWidth={1.9} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Link href={`/${tenant}/tasks`} className={cn('truncate text-[14px] font-medium hover:underline', done && 'text-slate line-through')}>{x.title}</Link>
          <span className="truncate text-[13px] text-slate">{done ? t('dash.agenda.done') : t('dash.agenda.dueToday')}</span>
        </span>
        <button
          type="button" role="checkbox" aria-checked={done} aria-label={t('needs.done')}
          onClick={() => update.mutate({ id: x.id, patch: { status: done ? 'TODO' : 'DONE' } })}
          className={cn('flex size-5 flex-none items-center justify-center rounded-[6px] outline-none focus-visible:ring-2 focus-visible:ring-focus', done ? 'bg-jade text-fg-on-primary' : 'shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]')}
        >
          {done && <CheckIcon size={12} strokeWidth={3} />}
        </button>
      </div>,
    );
  });
  if (marker === today.length && today.length > 0) rows.push(<NowLine key="now" label={clock24(now)} />);
  return (
    <Widget icon={CalendarIcon} title={t('dash.agenda.title')} subtitle={t('dash.agenda.subtitle', { count: today.length, date: dateShort })} menuHref={`/${tenant}/tasks`} className={span[6]} testId="widget-agenda">
      {today.length === 0 ? <p className="m-0 text-[14px] text-slate">{t('schedule.empty')}</p> : <div className="flex flex-col">{rows}</div>}
    </Widget>
  );
}

function NowLine({ label }: { label: string }) {
  return (
    <div className="flex h-5 items-center gap-2" aria-hidden>
      <span className="w-12 flex-none font-mono text-[12px] font-semibold text-jade-text">{label}</span>
      <span className="h-0.5 flex-1 rounded-[1px] bg-jade" />
    </div>
  );
}

/** Deals of yours that are stuck or overdue and due by the end of the chosen period, amounts in the chosen currency. */
function DealsAttention({ tenant, now }: { tenant: string; now: Date }) {
  const t = useTranslations('home.dash.deals');
  const locale = useLocale();
  const { range, currency } = useHomePrefs('7d');
  const figures = useHomeFigures('me', range, currency);
  const att = figures.data?.me?.attention;
  const list = att?.items ?? [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const date = (iso: string) => userDateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso));
  return (
    <Widget icon={WarningIcon} title={t('title')} subtitle={att ? `${t('subtitle')} · ${t('count', { count: att.count })}` : t('subtitle')} menuHref={`/${tenant}/objects/opportunity`} className={span[6]} testId="widget-deals">
      {list.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{figures.isPending ? '…' : t('empty')}</p>
      ) : (
        <div className="flex flex-col">
          {list.map((d, i) => {
            const past = d.closeDate ? new Date(d.closeDate).getTime() < today : false;
            return (
              <div key={d.id} className={cn('flex flex-col gap-2 py-3', i < list.length - 1 && 'border-b border-divider')}>
                <div className="flex items-baseline gap-3">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Link href={`/${tenant}/objects/opportunity/${d.id}`} className="truncate text-[14px] font-semibold hover:underline">{d.name}</Link>
                    <span className="text-[13px] text-slate">{[stageLabel(d.stage), d.closeDate ? t('closes', { date: date(d.closeDate) }) : null].filter(Boolean).join(' · ')}</span>
                  </span>
                  {d.amount ? <span className="text-[14px] font-semibold tabular-nums">{fullMoney(d.amount.amountMinor, d.amount.currencyCode, locale)}</span>
                    : d.noRateCurrency ? <span className="text-[13px] text-slate">{t('noRate', { from: d.noRateCurrency, to: currency })}</span> : null}
                </div>
                <div className="flex items-center justify-between">
                  {d.isRotting ? (
                    <WChip tone="amber" icon={<ClockIcon size={12} strokeWidth={2} />}>{t('rotting', { days: daysBetween(new Date(d.rottingSince ?? now), now), stage: stageLabel(d.stage) })}</WChip>
                  ) : (
                    <WChip tone={past ? 'amber' : 'neutral'} icon={past ? <ClockIcon size={12} strokeWidth={2} /> : <NeutralIcon size={12} strokeWidth={2} />}>{t('closePassed')}</WChip>
                  )}
                  <Link href={`/${tenant}/objects/opportunity/${d.id}`} className="text-[13px] font-semibold text-jade-link hover:underline">{t('update')}</Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Widget>
  );
}

function WhatsAppWaiting({ data, tenant, now }: { data: TodayData; tenant: string; now: Date }) {
  const t = useTranslations('home.dash.chats');
  const list = data.conversations.filter((c) => c.status === 'OPEN' && c.channel.toUpperCase() === 'WHATSAPP' && (c.unreadCount > 0 || c.slaBreached)).slice(0, 4);
  return (
    <Widget icon={ConversationsIcon} title={t('title')} subtitle={t('subtitle')} menuHref={`/${tenant}/inbox`} className={span[8]} testId="widget-chats">
      {list.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('empty')}</p>
      ) : (
        <div className="flex flex-col">
          {list.map((c, i) => {
            const who = c.personName ?? c.contactAddress ?? c.subject;
            const closed = c.windowOpen === false;
            const due = c.nextResponseDueAt ?? c.firstResponseDueAt;
            const left = due ? new Date(due).getTime() - now.getTime() : null;
            return (
              <div key={c.id} className={cn('flex min-h-[60px] items-center gap-3', i < list.length - 1 && 'border-b border-divider')}>
                <span className="flex size-8 flex-none items-center justify-center rounded-full bg-divider text-[12px] font-semibold text-slate-strong">{initialsOf(who)}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[14px] font-semibold">{who}</span>
                  <span className="truncate text-[13px] text-slate-strong">{c.lastMessagePreview ?? c.subject}</span>
                </span>
                {closed ? (
                  <WChip pill icon={<LockIcon size={12} strokeWidth={2.2} />}>{t('closed')}</WChip>
                ) : left !== null ? (
                  <WChip pill tone={left < 2 * 3_600_000 ? 'amber' : 'neutral'} icon={<ClockIcon size={12} strokeWidth={2.2} />}>{left <= 0 ? t('overdue') : t('left', { time: timeLeft(left) })}</WChip>
                ) : (
                  <WChip pill icon={<ClockIcon size={12} strokeWidth={2.2} />}>{t('open')}</WChip>
                )}
                <WButton height={32} href={`/${tenant}/inbox`}>{closed ? t('template') : t('reply')}</WButton>
              </div>
            );
          })}
        </div>
      )}
    </Widget>
  );
}

const CIRC = 2 * Math.PI * 52;

function Donut({ label, centre, won, commit }: { label: string; centre: string; won: number; commit: number }) {
  const t = useTranslations('home.dash.quota');
  const wl = Math.max(0, won * CIRC - 2);
  const cl = Math.max(0, commit * CIRC - 2);
  return (
    <svg width={128} height={128} viewBox="0 0 128 128" role="img" aria-label={label} className="flex-none">
      <circle cx={64} cy={64} r={52} fill="none" stroke="var(--k-divider)" strokeWidth={14} />
      <circle cx={64} cy={64} r={52} fill="none" stroke="var(--k-chart-1)" strokeWidth={14} strokeDasharray={`${wl.toFixed(1)} ${CIRC.toFixed(1)}`} strokeDashoffset={0} transform="rotate(-90 64 64)" />
      <circle cx={64} cy={64} r={52} fill="none" stroke="var(--k-chart-2)" strokeWidth={14} strokeDasharray={`${cl.toFixed(1)} ${CIRC.toFixed(1)}`} strokeDashoffset={-(won * CIRC + 2).toFixed(1)} transform="rotate(-90 64 64)" />
      <text x={64} y={66} textAnchor="middle" fontSize={24} fontWeight={600} fill="var(--k-ink)" style={{ fontVariantNumeric: 'tabular-nums' }}>{centre}</text>
      <text x={64} y={84} textAnchor="middle" fontSize={12} fill="var(--k-slate)">{t('ofQuota')}</text>
    </svg>
  );
}

function Quota({ tenant, now }: { tenant: string; now: Date }) {
  const t = useTranslations('home.dash.quota');
  const tr = useTranslations('home.dash.range');
  const locale = useLocale();
  const { range, currency } = useHomePrefs('7d');
  const fc = useHomeFigures('me', range, currency);
  const d = fc.data;
  const cur = d?.currency ?? currency;
  const money = (minor: number) => compactMoney(String(Math.round(minor)), cur, locale);
  const me = d?.me;
  const s = { won: me?.amounts.CLOSED ?? 0, commit: me?.amounts.COMMIT ?? 0, quota: me?.quota ?? 0 };
  const hasQuota = s.quota > 0;
  const wonShare = hasQuota ? Math.min(1, s.won / s.quota) : 0;
  const commitOnly = Math.max(0, s.commit - s.won);
  const commitShare = hasQuota ? Math.min(1 - wonShare, commitOnly / s.quota) : 0;
  const gap = Math.max(0, s.quota - s.commit);
  const end = d ? new Date(`${d.windows.open.to}T23:59:59`) : null;
  const days = end ? Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 86_400_000)) : 0;
  const period = range === 'quarter' && d?.periodName ? d.periodName : tr(range);
  return (
    <Widget icon={ForecastIcon} title={t('title')} subtitle={t('subtitle', { period })} menuHref={`/${tenant}/revenue/forecast`} gap={4} className={span[4]} testId="widget-quota">
      {d && d.noRate.length > 0 ? (
        <NoRate from={d.noRate} to={cur} />
      ) : !d ? (
        <p className="m-0 text-[14px] text-slate">…</p>
      ) : !hasQuota ? (
        <p className="m-0 text-[14px] text-slate">{t('empty')} <Link href={`/${tenant}/revenue/forecast`} className="font-medium text-jade-link hover:underline">{t('openForecast')}</Link></p>
      ) : (
        <>
          <div className="flex items-center gap-5">
            <Donut label={t('aria', { pct: pct(s.won, s.quota) })} centre={`${pct(s.won, s.quota)}%`} won={wonShare} commit={commitShare} />
            <div className="flex flex-1 flex-col gap-2">
              <Legend swatch="bg-chart-1" label={t('won')} value={money(s.won)} />
              <Legend swatch="bg-chart-2" label={t('commit')} value={money(commitOnly)} />
              <Legend swatch="bg-divider shadow-[inset_0_0_0_1px_var(--k-ring-control)]" label={t('gap')} value={money(gap)} />
            </div>
          </div>
          <span className="border-t border-divider pt-3 text-[13px] text-slate-strong">
            {t.rich('footer', { quota: money(s.quota), need: money(Math.max(0, s.quota - s.won)), days, b: (c) => <span className="font-semibold text-ink tabular-nums">{c}</span> })}
          </span>
        </>
      )}
    </Widget>
  );
}

export function Legend({ swatch, label, value }: { swatch: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <span className={cn('size-2.5 rounded-[3px]', swatch)} />
      <span className="flex-1 text-slate-strong">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}

export function RecentWidget({ tenant, className }: { tenant: string; className?: string }) {
  const t = useTranslations('home');
  const recent = useRecent();
  return (
    <Widget icon={ClockIcon} title={t('dash.recent')} className={className} testId="widget-recent">
      {recent.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{t('recent.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {recent.slice(0, 5).map((r) => (
            <li key={`${r.object}:${r.id}`}>
              <Link href={`/${tenant}/objects/${r.object}/${r.id}`} className="flex min-h-9 items-center gap-2 text-[14px] font-medium hover:underline">
                <Avatar name={r.label} size="xs" />
                <span className="truncate">{r.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  );
}

/** "Needs you" kept as a card: the ranked list with its snooze, done and J/K/Enter/Y/H/Z shortcuts. */
export function NeedsCard({ needs, actions, clear, lead, className }: { needs: NeedItem[]; actions: NeedsActions; clear: ReactNode; lead?: ReactNode; className?: string }) {
  const t = useTranslations('home');
  return (
    <Widget icon={WarningIcon} title={t('needs.cardTitle')} subtitle={t('needs.count', { count: needs.length })} className={className} testId="widget-needs">
      <div id="needs" className="flex flex-col gap-2">
        {lead}
        <NeedsYou items={needs} actions={actions} empty={clear} card />
      </div>
    </Widget>
  );
}

/** Sales rep Home: next best actions, agenda, deals, chats, quota, then everything else that needs you. */
export function RepHome({ data, needs, actions, tenant, now, headline, clear }: { data: TodayData; needs: NeedItem[]; actions: NeedsActions; tenant: string; now: Date; headline: ReactNode; clear: ReactNode }) {
  return (
    <WidgetGrid>
      <NextBestActions needs={needs} actions={actions} now={now} />
      <Agenda tenant={tenant} now={now} />
      <DealsAttention tenant={tenant} now={now} />
      <WhatsAppWaiting data={data} tenant={tenant} now={now} />
      <Quota tenant={tenant} now={now} />
      <NeedsCard needs={needs} actions={actions} clear={clear} lead={headline} className={span[8]} />
      <RecentWidget tenant={tenant} className={span[4]} />
    </WidgetGrid>
  );
}
