'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Skeleton } from '@kasuwa/ui';
import { useAccess } from '@/features/actions/access';
import { Initials, Pill, Seg, SideCard, relRowBtn, type PillTone } from '@/features/relay/relay-ui';
import { useConfirm } from '@/shell/confirm';
import { useExitJourney, useJourneyPeople, type JourneyPerson } from './use-journey-people';

/** Step-kind labels come from the journey builder's catalog. */
const CHIP_NS = 'mktA.journey';
const TONE: Record<string, PillTone> = { active: 'champagne', completed: 'neutral', goal_reached: 'jade', exited: 'neutral' };

/** Results view of a journey: who is in it right now, with a way to take one person out. */
export function JourneyPeopleCard({ journeyId }: { journeyId: string }) {
  const t = useTranslations('w24cMarketing.journeyPeople');
  const chip = useTranslations(CHIP_NS);
  const confirm = useConfirm();
  const access = useAccess();
  const q = useJourneyPeople(journeyId);
  const exit = useExitJourney(journeyId);
  const [view, setView] = useState<'active' | 'done'>('active');
  const canExit = access.has('MARKETING_SEND');
  const all = q.data ?? [];
  const rows = all.filter((e) => (view === 'active' ? e.status === 'active' : e.status !== 'active'));

  const onExit = async (e: JourneyPerson) => {
    const ok = await confirm({ title: t('exitTitle', { name: e.personName }), description: t('exitBody'), confirmLabel: t('exit'), danger: true });
    if (ok) exit.mutate(e.id);
  };
  return (
    <SideCard title={t('title')} action={<Seg size={28} label={t('view')} value={view} onChange={setView} options={[{ value: 'active', label: t('active') }, { value: 'done', label: t('finished') }]} />}>
      {q.isPending ? <Skeleton className="h-24" /> : q.isError ? <p role="alert" className="m-0 text-[14px] text-status-critical-text">{t('error')}</p> : rows.length === 0 ? (
        <p className="m-0 text-[14px] text-slate">{all.length === 0 ? t('empty') : t(view === 'active' ? 'noneActive' : 'noneFinished')}</p>
      ) : (
        <div className="flex flex-col">
          {rows.map((e) => (
            <div key={e.id} className="flex min-h-12 items-center gap-3 border-t border-divider">
              <Initials name={e.personName} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-medium">{e.personName}</span>
                <span className="truncate text-[12px] text-slate">{e.status === 'active' ? (e.stepLabel ? t('atStep', { step: chip(`chip.${e.stepLabel}`) }) : t('waiting')) : t(t.has(`reason.${e.exitReason ?? e.status}`) ? `reason.${e.exitReason ?? e.status}` : 'reason.exited')}</span>
              </span>
              {e.status === 'active'
                ? <button type="button" className={relRowBtn} disabled={!canExit || exit.isPending} title={canExit ? undefined : t('noAccess')} onClick={() => void onExit(e)}>{t('exit')}</button>
                : <Pill tone={TONE[e.status] ?? 'neutral'}>{t(`state.${e.status}`)}</Pill>}
            </div>
          ))}
        </div>
      )}
      <span className="text-[12px] text-slate">{t('note')}</span>
    </SideCard>
  );
}
