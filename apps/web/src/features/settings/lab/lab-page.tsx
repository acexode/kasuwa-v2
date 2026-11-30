'use client';

import { useTranslations } from 'next-intl';
import { AiHistoryIcon, AskAiSparkleIcon, BoardIcon, SkeletonRows, SparklesIcon, SplitIcon, Switch, WarningIcon, type IconComponent } from '@kasuwa/ui';
import { api } from '@/lib/api';
import { SettingsPage } from '../chrome';
import { useAction, useData } from '../security/use-s1';
import { AsideCard, AttentionBar } from '../you-ui';

export type LabFlag = { key: string; label: string; description: string; enabled: boolean; available?: boolean };

/** One drawn icon per known flag; a flag the page has never heard of gets the sparkle. */
const ICONS: Record<string, IconComponent> = {
  'ai-record-summaries': SparklesIcon,
  'kanban-wip-limits': BoardIcon,
  'command-menu-ask-ai': AskAiSparkleIcon,
  'workflow-versions-diff': SplitIcon,
  'timeline-grouping': AiHistoryIcon,
};

/** Workspace feature toggles. Each switch saves immediately. */
export function LabPage() {
  const t = useTranslations('wsettings');
  const tn = useTranslations('w20b');
  const q = useData<LabFlag[]>('/workspace/lab');
  const toggle = useAction((a: { key: string; enabled: boolean }) => api.put(`/workspace/lab/${a.key}`, { enabled: a.enabled }));
  const list = q.data ?? [];
  return (
    <SettingsPage
      wide
      title={t('lab.title')}
      description={tn('lab.description')}
      aside={
        <AsideCard title={tn('lab.aboutTitle')}>
          <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[13px] leading-normal">
            <li><b className="font-semibold">{tn('lab.about1')}</b></li>
            <li className="text-slate">{tn('lab.about2')}</li>
            <li className="text-slate">{tn('lab.about3', { on: list.filter((f) => f.enabled).length, total: list.length })}</li>
          </ul>
        </AsideCard>
      }
    >
      <AttentionBar icon={<WarningIcon size={16} aria-hidden />}>
        <strong className="font-semibold">{tn('lab.warningLead')}</strong> {tn('lab.warningBody')}
      </AttentionBar>
      <div className="flex flex-col gap-4">
        {q.isPending && <SkeletonRows count={4} />}
        {list.map((f) => {
          const Icon = ICONS[f.key] ?? SparklesIcon;
          return (
            <section key={f.key} className="flex items-start gap-4 rounded-card bg-surface p-5 shadow-[0_0_0_1px_var(--k-ring)]">
              <span aria-hidden className={`flex size-10 flex-none items-center justify-center rounded-menu ${f.enabled ? 'bg-jade-tint text-jade-text' : 'bg-field text-slate-strong'}`}><Icon size={18} /></span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="m-0 text-[16px] font-semibold">{f.label}</h2>
                <p className="m-0 text-[14px] text-slate">{f.description}</p>
              </div>
              {f.available === false ? <span className="flex-none self-center text-[13px] font-medium text-slate">{tn('lab.notYet')}</span> : <Switch label={f.label} checked={f.enabled} onCheckedChange={(enabled) => toggle.mutate({ key: f.key, enabled })} />}
            </section>
          );
        })}
        {q.data?.length === 0 ? <p className="m-0 text-[14px] text-slate">{t('lab.none')}</p> : null}
      </div>
    </SettingsPage>
  );
}
