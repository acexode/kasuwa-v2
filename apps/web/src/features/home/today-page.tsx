'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Avatar, Button, cn, Skeleton, Stat, StatusChip, type StatusTone } from '@kasuwa/ui';
import { useRecent } from '@/features/actions/recent';
import { useAccess } from '@/features/actions/access';
import { useUpdateTask } from '@/features/activities/api';
import { getTenant } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/preferences';
import { setAgentState, useAgentState, type AgentState } from '@/navigation/shell-prefs';
import { BreadcrumbSlot } from '@/shell/page-chrome';
import { useMinWidth } from '@/shell/use-min-width';
import { BpoSetup } from './bpo-setup';
import { FirstRun, useSetupLocal } from './first-run';
import { useSetupProgress } from './setup-progress';
import { HomeHeader } from './home-header';
import { useHomePrefs } from './home-prefs';
import { useHomeFigures } from './today-extra';
import { ManagerHome } from './manager-home';
import { RepHome } from './rep-home';
import { useMembership } from './use-member';
import { NeedsYou, type NeedsActions } from './needs-you';
import { buildFacts, closingThisWeek, pendingPayments } from './today-facts';
import {
  applySnoozes, compactMoney, conversationsToNeeds, dealsToNeeds, endOfDay, isManagerRole, pickHeadline, resolveLayout, sortNeeds, sumMoney, tasksToNeeds, type TodayLayout,
} from './today-model';
import { layoutOverride, useTodayLocal } from './today-state';
import { useTodayData, type TodayData } from './today-data';

const greetingKey = (h: number) => (h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening');

function Headline({ facts, tenant, compact }: { facts: ReturnType<typeof pickHeadline>; tenant: string; compact?: boolean }) {
  const t = useTranslations('home');
  const Tag = compact ? 'p' : 'h1';
  return (
    <Tag className={compact ? 'm-0 text-[13px] leading-[1.5] text-slate-strong' : 'm-0 max-w-[900px] text-[length:var(--k-type-display,32px)] leading-[1.3] font-semibold tracking-[-0.025em] max-md:text-2xl max-md:tracking-[-0.02em]'} aria-live="polite">
      {facts.map((f, i) => (
        <span key={f.key}>
          {i > 0 && ' '}
          {t.rich(`headline.${f.key}`, {
            ...f.values,
            n: (chunks) => (f.href ? <Link href={f.href} className="font-semibold tabular-nums hover:underline">{chunks}</Link> : <span className="font-semibold tabular-nums">{chunks}</span>),
          })}
        </span>
      ))}
      {!compact && <span className="sr-only">{tenant}</span>}
    </Tag>
  );
}

/** On mobile each block is a full-bleed white band under a quiet heading; `bleed` lists run edge to edge, the rest keep the gutter. */
function Block({ title, hint, children, className, bleed }: { title: string; hint?: ReactNode; children: ReactNode; className?: string; bleed?: boolean }) {
  return (
    <section aria-label={title} className={cn('flex flex-col gap-3 max-md:gap-0', className)}>
      <div className="flex items-baseline justify-between max-md:px-4 max-md:pt-[18px] max-md:pb-2">
        <h2 className="m-0 text-xs font-semibold tracking-[0.08em] uppercase max-md:text-slate-strong">{title}</h2>
        {hint && <span className="text-sm text-fg-muted max-md:text-[13px] max-md:text-slate">{hint}</span>}
      </div>
      <div className={cn('flex flex-col', !bleed && 'max-md:px-4')}>{children}</div>
    </section>
  );
}

function Numbers({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-1 xl:grid-cols-2">{children}</div>;
}

function Schedule({ data, tenant }: { data: TodayData; tenant: string }) {
  const t = useTranslations('home');
  const f = useFormat();
  const now = new Date();
  const end = endOfDay(now);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const today = data.tasks
    .filter((x) => x.dueAt && new Date(x.dueAt).getTime() >= start && new Date(x.dueAt).getTime() < end)
    .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime());
  return (
    <Block title={t('schedule.title')} hint={t('schedule.count', { count: today.length })} bleed>
      {today.length === 0 ? (
        <p className="m-0 text-base text-fg-muted max-md:pb-2">{t('schedule.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col border-ring p-0 max-md:border-y max-md:bg-surface">
          {today.map((x) => (
            <li key={x.id} className="flex gap-3 border-b border-divider py-2 max-md:min-h-16 max-md:items-center max-md:px-4 max-md:py-2 max-md:last:border-b-0">
              <span className="w-12 shrink-0 text-sm max-md:w-[4.5rem] max-md:whitespace-nowrap text-fg-muted tabular-nums max-md:font-mono max-md:text-[13px] max-md:text-ink">{f.time(x.dueAt!)}</span>
              <Link href={`/${tenant}/tasks`} className="min-w-0 truncate text-base font-medium hover:underline max-md:text-[15px]">{x.title}</Link>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

function Recent({ tenant }: { tenant: string }) {
  const t = useTranslations('home');
  const recent = useRecent();
  return (
    <Block title={t('recent.title')}>
      {recent.length === 0 ? (
        <p className="m-0 text-base text-fg-muted">{t('recent.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
          {recent.slice(0, 5).map((r) => (
            <li key={`${r.object}:${r.id}`}>
              <Link href={`/${tenant}/objects/${r.object}/${r.id}`} className="inline-flex h-6 items-center gap-1.5 rounded-sm text-sm font-medium hover:underline">
                <Avatar name={r.label} size="xs" />
                <span className="truncate">{r.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

const STATE_TONE: Record<AgentState, StatusTone> = { available: 'available', wrap: 'wrap', break: 'wrap', offline: 'offline' };

function YourState({ tenant }: { tenant: string }) {
  const t = useTranslations('home.shift');
  const ts = useTranslations('shell.agent.state');
  const rec = useAgentState(tenant);
  return (
    <Block title={t('yourState')} hint={<StatusChip tone={STATE_TONE[rec.state]}>{ts(rec.state)}</StatusChip>}>
      <div role="group" aria-label={t('yourState')} className="flex flex-wrap gap-2">
        {(['available', 'break', 'wrap', 'offline'] as const).map((s) => (
          <Button key={s} size="sm" variant={rec.state === s ? 'primary' : 'secondary'} aria-pressed={rec.state === s} onClick={() => setAgentState(tenant, s)}>{ts(s)}</Button>
        ))}
      </div>
    </Block>
  );
}

function SalesAside({ data, tenant }: { data: TodayData; tenant: string }) {
  const t = useTranslations('home.numbers');
  const f = useFormat();
  const locale = useLocale();
  const now = new Date();
  const open = data.deals.filter((d) => d.stage !== 'WON' && d.stage !== 'LOST');
  const pipeline = sumMoney(open);
  const won = sumMoney(data.won, pipeline?.currencyCode);
  const closing = closingThisWeek(data.deals, now);
  const money = (m: { amountMinor: string; currencyCode: string } | null) => (m ? <span title={f.money(m)}>{compactMoney(m.amountMinor, m.currencyCode, locale)}</span> : '—');
  return (
    <>
      <Block title={t('title')} hint={userDateTimeFormat(locale, { month: 'long' }).format(now)}>
        <Numbers>
          <Stat label={t('pipeline')} value={money(pipeline)} delta={t('openDeals', { count: open.length })} />
          <Stat label={t('won')} value={money(won)} delta={t('wonDeals', { count: data.won.length })} />
          <Stat label={t('closingWeek')} value={closing.length} delta={money(sumMoney(closing, pipeline?.currencyCode))} />
        </Numbers>
      </Block>
      <Schedule data={data} tenant={tenant} />
      <Recent tenant={tenant} />
    </>
  );
}

function ShiftAside({ data, tenant }: { data: TodayData; tenant: string }) {
  const t = useTranslations('home.shift');
  const f = useFormat();
  const waiting = data.conversations.filter((c) => c.status === 'OPEN');
  const oldest = waiting.filter((c) => c.unreadCount > 0 && c.lastMessageAt).sort((a, b) => new Date(a.lastMessageAt!).getTime() - new Date(b.lastMessageAt!).getTime())[0];
  return (
    <>
      <YourState tenant={tenant} />
      <Block title={t('queue')}>
        <Numbers>
          <Stat label={t('waiting')} value={waiting.length} delta={t('waitingHint')} />
          <Stat label={t('oldest')} value={oldest?.lastMessageAt ? f.relative(oldest.lastMessageAt) : '—'} />
        </Numbers>
      </Block>
      <Schedule data={data} tenant={tenant} />
      <Recent tenant={tenant} />
    </>
  );
}

function FloorAside({ data, tenant }: { data: TodayData; tenant: string }) {
  const t = useTranslations('home.floor');
  const fl = data.floor;
  const mm = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const available = fl ? (fl.agents.byState.AVAILABLE ?? 0) : null;
  return (
    <>
      <Block title={t('title')} hint={fl ? t('live') : undefined}>
        {fl ? (
          <Numbers>
            <Stat label={t('serviceLevel')} value={fl.slaPercent === null ? '—' : `${Math.round(fl.slaPercent)}%`} />
            <Stat label={t('waiting')} value={fl.callsWaiting} />
            <Stat label={t('longestWait')} value={mm(fl.longestWaitSeconds)} />
            <Stat label={t('agentsAvailable')} value={t('ofTotal', { available: available ?? 0, total: fl.agents.total })} />
          </Numbers>
        ) : (
          <p className="m-0 text-base text-fg-muted">{t('noBoard')} <Link className="font-medium text-primary underline" href={`/${tenant}/wallboards`}>{t('openWallboards')}</Link></p>
        )}
      </Block>
      <Schedule data={data} tenant={tenant} />
      <Recent tenant={tenant} />
    </>
  );
}

function ShopAside({ data, tenant }: { data: TodayData; tenant: string }) {
  const t = useTranslations('home.shop');
  const f = useFormat();
  const locale = useLocale();
  const now = new Date();
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const paid = data.payments.filter((p) => p.status === 'SUCCEEDED' && p.paidAt && new Date(p.paidAt).getTime() >= weekAgo);
  const pending = pendingPayments(data.payments);
  const money = (m: { amountMinor: string; currencyCode: string } | null) => (m ? <span title={f.money(m)}>{compactMoney(m.amountMinor, m.currencyCode, locale)}</span> : '—');
  return (
    <>
      <Block title={t('title')} hint={t('week')}>
        <Numbers>
          <Stat label={t('sales')} value={money(sumMoney(paid))} />
          <Stat label={t('unpaid')} value={money(sumMoney(pending))} delta={t('links', { count: pending.length })} />
        </Numbers>
      </Block>
      <Schedule data={data} tenant={tenant} />
      <Recent tenant={tenant} />
    </>
  );
}

/** Today: a ranked list of what needs you, a headline that leads with the most important fact, and the numbers for your kind of work. */
/** Home. A contact-centre workspace gets its setup checklist above whichever layout applies. */
export function TodayPage() {
  const { tenant: routeTenant } = useParams<{ tenant: string }>();
  const tenant = routeTenant ?? getTenant() ?? '';
  return (
    <>
      <BpoSetup tenant={tenant} />
      <TodayBody />
    </>
  );
}

function TodayBody() {
  const t = useTranslations('home');
  const locale = useLocale();
  const f = useFormat();
  const { tenant: routeTenant } = useParams<{ tenant: string }>();
  const tenant = routeTenant ?? getTenant() ?? '';
  const { state } = useAuth();
  const access = useAccess();
  const desktop = useMinWidth(768);
  const { role } = useMembership(tenant);
  const data = useTodayData(tenant);
  const local = useTodayLocal(tenant);
  const update = useUpdateTask();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  const homePrefs = useHomePrefs('7d');
  const [override, setOverride] = useState<string | null>(null);
  useEffect(() => setOverride(layoutOverride()), []);

  const name = state.me?.user.name?.split(' ')[0];
  const tr = (key: string, values?: Record<string, string | number>) => t(key, values);

  const setup = useSetupLocal(tenant);
  const resolved: TodayLayout = resolveLayout({
    override,
    floorPowers: access.ready && (access.has('BARGE_WHISPER') || access.has('QA_MANAGE')),
    manager: isManagerRole(role),
    tasks: data.tasks.length, conversations: data.conversations.length, deals: data.deals.length, pendingPayments: pendingPayments(data.payments).length, records: data.peopleCount,
  });
  // "Skip setup for now" returns the everyday layout even while the workspace is still empty.
  // A contact-centre workspace has its own checklist, so the sales-flavoured first-run page never replaces Home there.
  const bpo = useSetupProgress(tenant).data?.kind === 'bpo';
  const layout: TodayLayout = resolved === 'firstRun' && (setup.all || bpo) ? 'sales' : resolved;

  // On the dashboards, money in the headline follows the currency switch (rates come with the same read the widgets use).
  const dash = desktop && (layout === 'sales' || layout === 'manager');
  const rates = useHomeFigures('me', homePrefs.range, homePrefs.currency, dash).data;
  // Until the rates arrive (or when one is missing) a deal in another currency is left out rather than shown unconverted.
  const display = useMemo(() => (dash ? { currency: homePrefs.currency, rates: rates?.currency === homePrefs.currency ? rates.rates : {} } : undefined), [dash, homePrefs.currency, rates]);

  const needs = useMemo(() => {
    const all = [
      ...tasksToNeeds(data.tasks, now, tr, (d) => f.time(d)),
      ...conversationsToNeeds(data.conversations, now, tenant, tr),
      ...dealsToNeeds(data.deals, now, tenant, tr),
    ];
    return sortNeeds(applySnoozes(all, local.snoozes, local.dismissed, now));
  }, [data.tasks, data.conversations, data.deals, local.snoozes, local.dismissed, now, tenant, locale]);

  const facts = useMemo(
    () => pickHeadline(buildFacts({ layout, needs, deals: data.deals, payments: data.payments, conversations: data.conversations, floor: data.floor, now, tenant, locale, display })),
    [layout, needs, data, now, tenant, locale, display],
  );

  const actions: NeedsActions = {
    done: (item) => (item.taskId ? update.mutate({ id: item.taskId, patch: { status: 'DONE' } }) : local.dismiss(item.id)),
    undo: (item) => (item.taskId ? update.mutate({ id: item.taskId, patch: { status: 'TODO' } }) : local.restore(item.id)),
    snooze: (item, c) => local.snooze(item.id, c.until),
  };

  const dateLine = userDateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  const greeting = name ? t(`greeting.${greetingKey(now.getHours())}`, { name }) : t(`greetingAnon.${greetingKey(now.getHours())}`);

  const shell = (body: ReactNode) => (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-7 px-10 py-8 max-lg:px-6 max-md:gap-0 max-md:p-0" data-layout={layout}>
      <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
      <span className="text-sm text-fg-muted max-md:px-4 max-md:pt-4 max-md:pb-2 max-md:text-[13px] max-md:text-slate">{dateLine} · {greeting}</span>
      {body}
    </div>
  );

  if (data.loading && !data.tasks.length) {
    return shell(<div className="flex flex-col gap-3" aria-busy><Skeleton className="h-10 w-2/3" /><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>);
  }
  if (layout === 'firstRun') return <FirstRun tenant={tenant} data={data} name={name} />;
  const next = needs[0];

  // Desktop sales reps and managers get the dashboard; the mobile Today and the other layouts keep the list-led page below.
  if (desktop && (layout === 'sales' || layout === 'manager')) {
    const time = userDateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' }).format(now);
    const parts = userDateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).formatToParts(now);
    const p = (k: string) => parts.find((x) => x.type === k)?.value ?? '';
    const line = [`${p('weekday')} ${p('day')} ${p('month')}`, time, layout === 'manager' && role ? role : null].filter(Boolean).join(' · ');
    const headline = <Headline facts={facts} tenant={tenant} compact />;
    const clearMsg = next ? t('needs.clearNext', { title: next.title }) : t('needs.clear');
    return (
      <div className="flex w-full flex-col gap-5 px-8 pt-6 pb-8 leading-[normal] max-lg:px-6" data-layout={layout}>
        <BreadcrumbSlot><span className="font-medium">{t('title')}</span></BreadcrumbSlot>
        <HomeHeader greeting={greeting} line={line} tenant={tenant} defaultRange={layout === 'manager' ? 'quarter' : '7d'} />
        {layout === 'manager'
          ? <ManagerHome data={data} needs={needs} actions={actions} tenant={tenant} headline={headline} clear={clearMsg} />
          : <RepHome data={data} needs={needs} actions={actions} tenant={tenant} now={now} headline={headline} clear={clearMsg} />}
      </div>
    );
  }

  const aside =
    layout === 'shift' ? <ShiftAside data={data} tenant={tenant} /> : layout === 'floor' ? <FloorAside data={data} tenant={tenant} /> : layout === 'shop' ? <ShopAside data={data} tenant={tenant} /> : <SalesAside data={data} tenant={tenant} />;

  const clear = next ? t('needs.clearNext', { title: next.title }) : t('needs.clear');
  const bar = layout === 'shop' && (
    <div className="flex flex-wrap gap-2">
      <Link href={`/${tenant}/inbox`}><Button>{t('shop.replyAction')}</Button></Link>
      <Link href={`/${tenant}/payments`}><Button variant="secondary">{t('shop.linkAction')}</Button></Link>
      <Link href={`/${tenant}/objects/person`}><Button variant="secondary">{t('shop.customerAction')}</Button></Link>
    </div>
  );
  const shiftBar = layout === 'shift' && (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => setAgentState(tenant, 'available')}>{t('shift.start')}</Button>
    </div>
  );

  return shell(
    <>
      <div className="flex flex-col gap-4 max-md:gap-2 max-md:px-4 max-md:pb-1">
        <Headline facts={facts} tenant={tenant} />
        {bar}
        {shiftBar}
      </div>
      <div className="grid grid-cols-1 gap-8 border-t border-divider pt-6 max-md:gap-0 max-md:border-t-0 max-md:pt-0 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)] lg:gap-0">
        <div id="needs" className="min-w-0 lg:border-r lg:border-divider lg:pr-8">
          <NeedsYou items={needs} actions={actions} empty={clear} />
        </div>
        <aside className="flex min-w-0 flex-col gap-8 max-md:gap-0 lg:pl-8">{aside}</aside>
      </div>
    </>,
  );
}
