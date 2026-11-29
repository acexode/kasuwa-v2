'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Fragment, useRef } from 'react';
import type { JourneyStep } from '@kasuwa/shared';
import { DropdownMenu, MoreIcon, PlusIcon, Skeleton, TemplatesIcon, cn } from '@kasuwa/ui';
import { api, getTenant } from '@/lib/api';
import { useFormat } from '@/lib/preferences';
import { MarketingNav, stamp } from './marketing-nav';
import { useMk, useMkAction } from './hooks';
import { STEP_ICON } from './journey-tree';
import { JOURNEY_TEMPLATES, templateDefinition } from './journey-templates';
import { BodyRow, HeadRow, Meter, Pill, RelayHeader, RelayPage, StatCards, Surface, relBtn, relPrimary, type PillTone } from '@/features/relay/relay-ui';

type JourneyRow = {
  id: string; name: string; status: string; steps: JourneyStep['type'][]; entry: { kind?: string; event?: string } | null; entryName: string | null;
  goal: { kind?: string; event?: string } | null; active: number; enrolled: number; goalReached: number; conversion: number | null; updatedAt: string;
};
type Overview = {
  journeys: JourneyRow[];
  totals: { inJourney: number; activeJourneys: number; goalReachedThisMonth: number; enrolledThisMonth: number; messagesSent: number; failedSends: number; stuck: number; stuckTopReason: string | null };
};

const COLS = 'minmax(0,1.6fr) 196px 104px 96px 96px minmax(0,1fr) 88px 40px';
const TONE: Record<string, PillTone> = { active: 'jade', paused: 'champagne', draft: 'neutral', archived: 'neutral' };

/** Row of small step icons joined by hairlines; long journeys end in "+N". */
export function StepStrip({ types, size = 12 }: { types: JourneyStep['type'][]; size?: 12 }) {
  const shown = types.slice(0, 5);
  return (
    <span className="inline-flex items-center gap-1">
      {shown.map((ty, i) => {
        const Icon = STEP_ICON[ty];
        return (
          <Fragment key={i}>
            {i > 0 && <span aria-hidden className="h-px w-2 bg-ring-control" />}
            <span aria-hidden className="inline-flex size-6 items-center justify-center rounded-[6px] bg-surface-sunken text-slate-strong shadow-[inset_0_0_0_1px_var(--k-ring)]"><Icon size={size} /></span>
          </Fragment>
        );
      })}
      {types.length > shown.length && <span className="ml-1 text-[12px] text-slate tabular-nums">+{types.length - shown.length}</span>}
    </span>
  );
}

export function JourneysPage() {
  const t = useTranslations('mktA.journeys');
  const f = useFormat();
  const router = useRouter();
  const tenant = getTenant();
  const q = useMk<Overview>('/marketing/journeys/overview');
  const templatesRef = useRef<HTMLElement>(null);
  const act = useMkAction(({ id, verb }: { id: string; verb: 'activate' | 'pause' | 'archive' }) => api.post(`/marketing/journeys/${id}/${verb}`));
  const create = useMkAction((key: (typeof JOURNEY_TEMPLATES)[number]['key']) => {
    const tpl = JOURNEY_TEMPLATES.find((x) => x.key === key)!;
    return api.post<{ data: { id: string } }>('/records/journey', { name: t(`template.${key}.name`), entry: { kind: 'manual' }, definition: templateDefinition(tpl), status: 'draft' });
  }, { onDone: (r) => router.push(`/${tenant}/marketing/journeys/${r.data.id}`) });
  const rows = q.data?.journeys ?? [];
  const tot = q.data?.totals;
  const num = (n: number) => f.number(n);
  const ago = (n: number, unit: 'min' | 'h' | 'd') => t('ago', { n, unit });
  const starts = (j: JourneyRow) => {
    const k = j.entry?.kind;
    if (k === 'segment') return t('starts.segment', { name: j.entryName ?? '—' });
    if (k === 'form') return t('starts.form', { name: j.entryName ?? '—' });
    if (k === 'event') return t('starts.event', { event: t(`event.${j.entry?.event ?? 'form_submitted'}`) });
    return t('starts.manual');
  };
  const goalName = (j: JourneyRow) => (j.goal?.kind === 'engagement' && j.goal.event ? t(`goal.${j.goal.event}`) : j.goal ? t('goal.custom') : null);

  return (
    <RelayPage>
      <MarketingNav current="journeys" />
      <RelayHeader
        title={t('title')}
        count={q.data ? num(rows.length) : undefined}
        subtitle={t('subtitle')}
        actions={
          <>
            <button type="button" className={relBtn} onClick={() => templatesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><TemplatesIcon size={16} aria-hidden />{t('templates')}</button>
            <button type="button" className={relPrimary} onClick={() => router.push(`/${tenant}/marketing/journeys/new`)}><PlusIcon size={16} aria-hidden />{t('new')}</button>
          </>
        }
      />
      <StatCards
        items={[
          { key: 'in', label: t('stat.in'), value: tot ? num(tot.inJourney) : '—', sub: tot ? t('stat.acrossActive', { count: tot.activeJourneys }) : '' },
          { key: 'goal', label: t('stat.goal'), value: tot ? num(tot.goalReachedThisMonth) : '—', sub: tot ? t('stat.goalSub', { pct: tot.enrolledThisMonth ? Math.round((tot.goalReachedThisMonth / tot.enrolledThisMonth) * 100) : 0, n: num(tot.enrolledThisMonth) }) : '' },
          { key: 'sent', label: t('stat.sent'), value: tot ? num(tot.messagesSent) : '—', sub: tot ? t('stat.sentSub', { failed: num(tot.failedSends) }) : '' },
          { key: 'stuck', label: t('stat.stuck'), value: tot ? num(tot.stuck) : '—', sub: tot?.stuckTopReason ? t(`reason.${tot.stuckTopReason}`) : t('stat.stuckNone'), attention: !!tot?.stuck },
        ]}
      />
      <Surface className="overflow-x-auto">
        <div style={{ minWidth: 1000 }}>
        <HeadRow cols={COLS}>
          <span>{t('col.journey')}</span><span>{t('col.steps')}</span><span>{t('col.status')}</span><span className="text-right">{t('col.inNow')}</span><span className="text-right">{t('col.enrolled')}</span><span>{t('col.goal')}</span><span>{t('col.edited')}</span><span />
        </HeadRow>
        {q.isLoading ? <div className="p-4"><Skeleton className="h-16" /></div> : rows.length === 0 ? <p className="m-0 px-4 py-8 text-center text-md text-slate">{t('empty')}</p> : rows.map((j) => (
          <BodyRow key={j.id} cols={COLS} min={72}>
            <span className="flex min-w-0 flex-col">
              <Link href={`/${tenant}/marketing/journeys/${j.id}`} className="truncate font-semibold text-ink no-underline hover:underline">{j.name}</Link>
              <span className="truncate text-[12px] text-slate">{starts(j)}</span>
            </span>
            <StepStrip types={j.steps} />
            <Pill tone={TONE[j.status] ?? 'neutral'}>{t(`status.${j.status}`)}</Pill>
            <span className="text-right font-semibold tabular-nums">{num(j.active)}</span>
            <span className="text-right tabular-nums">{num(j.enrolled)}</span>
            {goalName(j) ? (
              <span className="flex flex-col gap-1">
                <span className="text-[13px] text-slate-strong">{goalName(j)}</span>
                <span className="flex items-center gap-2"><Meter pct={j.conversion ?? 0} tone="bg-jade" /><span className="w-10 text-right text-[13px] font-semibold tabular-nums">{j.conversion === null ? '—' : `${j.conversion}%`}</span></span>
              </span>
            ) : <span className="text-[13px] text-slate-strong">{t('goalNotSet')}</span>}
            <span className="text-[13px] text-slate">{stamp(j.updatedAt, f.locale, ago)}</span>
            <DropdownMenu
              trigger={<button type="button" aria-label={t('actions')} title={t('actions')} className="relative flex size-8 flex-none items-center justify-center rounded-[10px] border-0 bg-transparent text-slate-strong outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus"><MoreIcon size={18} aria-hidden /></button>}
              items={[
                { label: t('menu.open'), onSelect: () => router.push(`/${tenant}/marketing/journeys/${j.id}`) },
                j.status === 'active' ? { label: t('menu.pause'), onSelect: () => act.mutate({ id: j.id, verb: 'pause' }) } : { label: t('menu.activate'), onSelect: () => act.mutate({ id: j.id, verb: 'activate' }) },
                { label: t('menu.archive'), onSelect: () => act.mutate({ id: j.id, verb: 'archive' }) },
              ]}
            />
          </BodyRow>
        ))}
        </div>
      </Surface>
      <section ref={templatesRef} className="flex min-w-0 flex-col gap-3 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
        <div className="flex items-baseline justify-between gap-3"><h2 className="m-0 text-lg font-semibold">{t('fromTemplate')}</h2><span className="text-[13px] text-slate">{t('whatsappFirst')}</span></div>
        <div className="grid grid-cols-3 gap-3 max-lg:grid-cols-1">
          {JOURNEY_TEMPLATES.map((tpl) => (
            <button key={tpl.key} type="button" onClick={() => create.mutate(tpl.key)} className={cn('flex flex-col items-start gap-2 rounded-[12px] border-0 bg-transparent p-4 text-left shadow-[inset_0_0_0_1px_var(--k-ring)] outline-none hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus')}>
              <StepStrip types={tpl.steps.map((x) => x.type)} />
              <span className="text-[15px] font-semibold">{t(`template.${tpl.key}.name`)}</span>
              <span className="text-[14px] text-slate-strong">{t(`template.${tpl.key}.body`)}</span>
            </button>
          ))}
        </div>
      </section>
    </RelayPage>
  );
}
