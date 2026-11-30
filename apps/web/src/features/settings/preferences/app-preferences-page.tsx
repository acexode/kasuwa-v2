'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { cn, Switch } from '@kasuwa/ui';
import { relRowBtn } from '@/features/relay/relay-ui';
import { usePreferences, type Prefs } from '@/lib/preferences';
import { notify } from '@/shell/notify';
import { createStore } from '@/shell/registry/store';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { AsideCard, LabelledSelect, ToggleRow } from '../you-ui';

/**
 * USER LABS: opt-in per-user feature toggles. A feature registers one and reads it with `useUserLab(id)`.
 *   registerUserLab({ id: 'compact-timeline', labelKey: 'myfeature.lab.label', descriptionKey: 'myfeature.lab.hint' })
 */
export type UserLab = { id: string; labelKey: string; descriptionKey?: string };
const labs = createStore<ReadonlyMap<string, UserLab>>(new Map());
export const registerUserLab = (l: UserLab) => labs.set((m) => new Map(m).set(l.id, l));

export function useUserLab(id: string): boolean {
  return usePreferences().labs[id] === true;
}

type Draft = Pick<Prefs, 'openRecordsIn' | 'newTabOnModClick' | 'startPage' | 'rowsPerPage' | 'dealsView' | 'inboxView' | 'clickToCall' | 'openCallerRecord' | 'confirmTemplate' | 'confirmBulk' | 'confirmLeave'>;
const KEYS: (keyof Draft)[] = ['openRecordsIn', 'newTabOnModClick', 'startPage', 'rowsPerPage', 'dealsView', 'inboxView', 'clickToCall', 'openCallerRecord', 'confirmTemplate', 'confirmBulk', 'confirmLeave'];
export const PREF_DEFAULTS: Draft = {
  openRecordsIn: 'panel', newTabOnModClick: true, startPage: 'home', rowsPerPage: 50, dealsView: 'board', inboxView: 'assigned', clickToCall: 'softphone',
  openCallerRecord: true, confirmTemplate: true, confirmBulk: true, confirmLeave: true,
};

/** Little drawings of the three record layouts, built from tokens. */
function Layout({ id }: { id: Prefs['openRecordsIn'] }) {
  const line = 'h-1 rounded-full bg-seg-track';
  return (
    <span aria-hidden className="flex h-[72px] gap-1.5 overflow-hidden rounded-chip bg-field p-2">
      {id !== 'page' && (
        <span className="flex flex-1 flex-col gap-1.5 pt-1">{[0, 1, 2, 3].map((i) => <span key={i} className={line} />)}</span>
      )}
      <span className={cn('flex flex-col gap-1.5 rounded-[5px] bg-surface p-1.5 shadow-[inset_0_0_0_1px_var(--k-ring)]', id === 'panel' ? 'w-[55%]' : id === 'split' ? 'flex-1' : 'w-full')}>
        <span className="h-1.5 w-1/3 rounded-full bg-slate" />
        {[0, 1, 2].map((i) => <span key={i} className={line} />)}
      </span>
    </span>
  );
}

function Radio({ on }: { on: boolean }) {
  return <span aria-hidden className={cn('size-3.5 shrink-0 rounded-full', on ? 'shadow-[inset_0_0_0_4px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1.5px_var(--k-text-disabled)]')} />;
}

/** Per-user app behaviour: where records open, starting points, calls, safety checks and labs. Changes are drafted and saved together. */
export function AppPreferencesPage() {
  const t = useTranslations('appPreferences');
  const ty = useTranslations('you.prefs');
  const tr = useTranslations();
  const prefs = usePreferences();
  const registered = [...labs.use().values()];
  const saved: Draft = Object.fromEntries(KEYS.map((k) => [k, prefs[k]])) as Draft;
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [busy, setBusy] = useState(false);
  const d: Draft = { ...saved, ...edits };
  const set = <K extends keyof Draft>(k: K) => (v: Draft[K]) => setEdits((e) => ({ ...e, [k]: v }));
  const changed = KEYS.filter((k) => k in edits && edits[k] !== saved[k]);

  const save = async (patch: Partial<Draft>, after?: () => void) => {
    setBusy(true);
    try {
      await prefs.save(patch);
      after?.();
      notify.success(t('saved'));
    } finally {
      setBusy(false);
    }
  };
  const records: { id: Prefs['openRecordsIn']; label: string; hint: string }[] = [
    { id: 'panel', label: t('records.panel'), hint: ty('panelHint') },
    { id: 'page', label: t('records.page'), hint: ty('pageHint') },
    { id: 'split', label: ty('split'), hint: ty('splitHint') },
  ];
  const sel = (key: keyof Draft, label: string, hint: ReactNode, options: [string, string][]) => (
    <LabelledSelect
      label={label} hint={hint} value={String(d[key])} options={options.map(([value, l]) => ({ value, label: l }))}
      onValueChange={(v) => set(key)((typeof PREF_DEFAULTS[key] === 'number' ? Number(v) : v) as never)}
    />
  );

  return (
    <SettingsPage
      title={t('title')}
      description={ty('subtitle')}
      aside={
        <>
          <AsideCard title={ty('labTitle')}>
            <p className="m-0 text-[13.5px] leading-normal text-slate-strong">{ty('labHint')}</p>
            {registered.length === 0 && <p className="m-0 text-[13px] text-slate">{t('labs.empty')}</p>}
            {registered.map((l) => (
              <div key={l.id} className="flex items-start justify-between gap-3">
                <span className="flex flex-col">
                  <span className="text-[14px] font-medium">{tr(l.labelKey)}</span>
                  {l.descriptionKey && <span className="text-[13px] text-slate">{tr(l.descriptionKey)}</span>}
                </span>
                <Switch checked={prefs.labs[l.id] === true} aria-label={tr(l.labelKey)} onCheckedChange={(on) => void prefs.save({ labs: { [l.id]: on } }).then(() => notify.success(t('saved')))} />
              </div>
            ))}
          </AsideCard>
          <AsideCard title={ty('resetTitle')}>
            <p className="m-0 text-[13.5px] leading-normal text-slate-strong">{ty('resetHint')}</p>
            <button type="button" className={cn(relRowBtn, 'w-full')} disabled={busy} onClick={() => void save(PREF_DEFAULTS, () => setEdits({}))}>{ty('reset')}</button>
          </AsideCard>
        </>
      }
    >
      <SettingsCard>
        <SettingsBlock title={t('records.title')} description={t('records.openInHint')}>
          <div role="radiogroup" aria-label={t('records.openIn')} className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">
            {records.map((r) => {
              const on = d.openRecordsIn === r.id;
              return (
                <button
                  key={r.id} type="button" role="radio" aria-checked={on} aria-label={r.label} onClick={() => set('openRecordsIn')(r.id)}
                  className={cn('flex flex-col gap-2 rounded-nav bg-surface p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus', on ? 'shadow-[inset_0_0_0_1.5px_var(--k-jade)]' : 'shadow-[inset_0_0_0_1px_var(--k-ring-control)]')}
                >
                  <Layout id={r.id} />
                  <span className="flex gap-2 px-0.5 pb-0.5">
                    <Radio on={on} />
                    <span className="flex flex-col">
                      <span className={cn('text-[14px] leading-[14px]', on ? 'font-semibold' : 'font-medium')}>{r.label}</span>
                      <span className="pt-1 text-[12px] leading-snug text-slate">{r.hint}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <ToggleRow title={ty('newTab')} checked={d.newTabOnModClick} onChange={set('newTabOnModClick')} />
        </SettingsBlock>
        <SettingsBlock title={ty('starting')} description={ty('startingHint')}>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            {sel('startPage', ty('startPage'), undefined, (['home', 'deals', 'inbox', 'contacts', 'tasks'] as const).map((v) => [v, ty(`pages.${v}`)]))}
            {sel('rowsPerPage', ty('rows'), undefined, [['25', '25'], ['50', '50'], ['100', '100']])}
            {sel('dealsView', ty('dealsView'), undefined, [['board', ty('views.board')], ['list', ty('views.list')]])}
            {sel('inboxView', ty('inboxView'), undefined, [['assigned', ty('views.assigned')], ['all', ty('views.all')], ['unassigned', ty('views.unassigned')]])}
          </div>
        </SettingsBlock>
        <SettingsBlock title={ty('calls')} description={ty('callsHint')}>
          {sel('clickToCall', ty('clickCall'), ty('clickCallHint'), [['softphone', ty('call.softphone')], ['whatsapp', ty('call.whatsapp')], ['device', ty('call.device')]])}
          <ToggleRow title={ty('openCaller')} checked={d.openCallerRecord} onChange={set('openCallerRecord')} />
        </SettingsBlock>
        <SettingsBlock title={ty('safety')} description={ty('safetyHint')}>
          <ToggleRow title={ty('confirmTemplate')} hint={ty('confirmTemplateHint')} checked={d.confirmTemplate} onChange={set('confirmTemplate')} />
          <ToggleRow title={ty('confirmBulk')} checked={d.confirmBulk} onChange={set('confirmBulk')} />
          <ToggleRow title={ty('confirmLeave')} checked={d.confirmLeave} onChange={set('confirmLeave')} />
        </SettingsBlock>
      </SettingsCard>
      <SaveBar
        dirty={changed.length > 0} saving={busy}
        onSave={() => void save(Object.fromEntries(changed.map((k) => [k, edits[k]])), () => setEdits({})).catch((e) => notify.error(e))}
        onDiscard={() => setEdits({})}
        summary={changed.map((k) => ty(`fields.${k}`)).join(', ')}
      />
    </SettingsPage>
  );
}
