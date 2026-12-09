'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CheckIcon, cn, NotificationsIcon, Skeleton, WarningIcon } from '@kasuwa/ui';
import { CHANNELS, effective, KNOWN_TYPES, typeKey } from '@/features/notifications/preferences-page';
import { disablePush, enablePush, pushStatus, type PushStatus } from '@/features/notifications/push';
import { usePreferences, useSetPreference, type Channel, type Preference } from '@/features/notifications/use-notifications';
import { Pill, relRowBtn } from '@/features/relay/relay-ui';
import { LoadError } from '@/shell/load-error';
import { notify } from '@/shell/notify';
import { SaveBar, SettingsBlock, SettingsCard, SettingsPage } from '../chrome';
import { useMyProfile, useUpdateProfile } from '../profile/use-profile';
import { AsideCard, AttentionBar, LabelledSelect, ToggleRow } from '../you-ui';

/** The alerts the design lists, in its four groups. Each is stored under its type key; types other streams emit land in "Other". */
export const ALERT_GROUPS: { id: string; types: { type: string }[] }[] = [
  { id: 'tasks', types: [{ type: 'mention' }, { type: 'task.assigned' }, { type: 'task.reminder' }] },
  { id: 'inbox', types: [{ type: 'conversation.assigned' }, { type: 'conversation.waiting' }, { type: 'call.missed' }] },
  { id: 'deals', types: [{ type: 'deal.stage' }, { type: 'payment.received' }, { type: 'quote.accepted' }, { type: 'forecast.lock_reminder' }] },
  { id: 'approvals', types: [{ type: 'approval.requested' }, { type: 'approval.decided' }] },
];
const GRID = 'grid grid-cols-[minmax(0,1fr)_72px_72px_72px_88px] items-center max-sm:grid-cols-[minmax(0,1fr)_44px_44px_44px_52px]';
const QUIET_DEFAULT = { on: false, from: '21:00', to: '07:00', weekends: false, urgent: true };
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

type Quiet = typeof QUIET_DEFAULT;
const SUMMARY_DEFAULT = { on: false, hour: 7 };
type Summary = typeof SUMMARY_DEFAULT;

function CheckCell({ on, disabled, label, onChange }: { on: boolean; disabled?: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <span className="flex justify-center">
      <button
        type="button" role="checkbox" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
        className={cn(
          'flex size-[18px] items-center justify-center rounded-[6px] text-fg-on-primary outline-none focus-visible:ring-2 focus-visible:ring-focus',
          on ? 'bg-jade' : disabled ? 'cursor-not-allowed bg-surface-sunken shadow-[inset_0_0_0_1px_var(--k-ring)]' : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--k-ring-control)]',
        )}
      >
        {on && <CheckIcon size={12} strokeWidth={3} />}
      </button>
    </span>
  );
}

function browserName(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = navigator.userAgent;
  return /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
}

export function NotificationsSettingsPage() {
  const t = useTranslations('recordPage.notifications');
  const ty = useTranslations('you.notifications');
  const { tenant } = useParams<{ tenant: string }>();
  const prefs = usePreferences();
  const setPref = useSetPreference();
  const profile = useMyProfile();
  const update = useUpdateProfile();
  const [push, setPush] = useState<PushStatus>('unsupported');
  useEffect(() => void pushStatus().then(setPush).catch(() => setPush('unsupported')), []);
  const [matrix, setMatrix] = useState<Record<string, boolean>>({});
  const [quietEdit, setQuietEdit] = useState<Partial<Quiet>>({});
  const [summaryEdit, setSummaryEdit] = useState<Partial<Summary>>({});
  const [busy, setBusy] = useState(false);

  const data: Preference[] = useMemo(() => prefs.data ?? [], [prefs.data]);
  const savedQuiet: Quiet = { ...QUIET_DEFAULT, ...profile.data?.preferences.notifications?.quiet };
  const quiet: Quiet = { ...savedQuiet, ...quietEdit };
  const savedSummary: Summary = { ...SUMMARY_DEFAULT, ...profile.data?.preferences.notifications?.summary };
  const summaryNow: Summary = { ...savedSummary, ...summaryEdit };

  if (prefs.error) return <SettingsPage title={t('title')}><LoadError error={prefs.error} onRetry={() => void prefs.refetch()} /></SettingsPage>;
  if (!prefs.data) return <SettingsPage title={t('title')}><Skeleton className="h-64 w-full" /></SettingsPage>;

  const listed = (type: string) => ALERT_GROUPS.some((g) => g.types.some((a) => a.type === type)) || (KNOWN_TYPES as readonly string[]).includes(type);
  const extra = [...new Set(data.map((p) => p.type))].filter((x) => x !== '*' && !listed(x));
  const groups = extra.length ? [...ALERT_GROUPS, { id: 'other', types: extra.map((type) => ({ type })) }] : ALERT_GROUPS;
  const total = groups.reduce((n, g) => n + g.types.length, 0);

  const key = (type: string, c: Channel) => `${type}|${c}`;
  const value = (type: string, c: Channel) => matrix[key(type, c)] ?? effective(data, type, c);
  const changedKeys = Object.keys(matrix).filter((k) => { const [type, c] = k.split('|') as [string, Channel]; return matrix[k] !== effective(data, type, c); });
  const alertsChanged = new Set(changedKeys.map((k) => k.split('|')[0])).size;
  const quietChanged = (Object.keys(quietEdit) as (keyof Quiet)[]).filter((k) => quietEdit[k] !== savedQuiet[k]);
  const summaryChanged = (Object.keys(summaryEdit) as (keyof Summary)[]).filter((k) => summaryEdit[k] !== savedSummary[k]);
  const dirty = changedKeys.length > 0 || quietChanged.length > 0 || summaryChanged.length > 0;
  const noPhone = !!profile.data && !profile.data.phone;
  const label = (type: string) => (t.has(`types.${typeKey(type)}`) ? t(`types.${typeKey(type)}`) : ty.has(`alerts.${typeKey(type)}`) ? ty(`alerts.${typeKey(type)}`) : type);

  const save = async () => {
    setBusy(true);
    try {
      await Promise.all(changedKeys.map((k) => { const [type, channel] = k.split('|') as [string, Channel]; return setPref.mutateAsync({ type, channel, enabled: matrix[k]! }); }));
      if (quietChanged.length) await update.mutateAsync({ preferences: { notifications: { quiet: Object.fromEntries(quietChanged.map((k) => [k, quietEdit[k]])) } } });
      if (summaryChanged.length) await update.mutateAsync({ preferences: { notifications: { summary: Object.fromEntries(summaryChanged.map((k) => [k, summaryEdit[k]])) } } });
      setMatrix({}); setQuietEdit({}); setSummaryEdit({});
      notify.success(ty('saved'));
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(false);
    }
  };
  const togglePush = async () => {
    try {
      if (push === 'subscribed') { await disablePush(); setPush('granted'); } else setPush(await enablePush());
    } catch (e) { notify.error(e); }
  };
  const browser = browserName() || ty('thisBrowser');
  const summary = [alertsChanged ? ty('alertsChanged', { count: alertsChanged }) : '', quietChanged.length ? ty('quietChanged') : '', summaryChanged.length ? ty('summaryChanged') : ''].filter(Boolean).join(' · ');
  const hourOpts = HOURS.map((h) => ({ value: h, label: h }));

  return (
    <SettingsPage
      title={t('title')}
      description={ty('subtitle', { count: total, groups: groups.length })}
      aside={
        <AsideCard title={ty('previewTitle')}>
          <div className="rounded-card bg-wa-wallpaper p-3">
            <div className="flex flex-col gap-2 rounded-menu bg-surface p-3 text-[13px] leading-normal">
              <span className="font-semibold">Kasuwa</span>
              <span>{ty.rich('previewBody', { b: (c) => <b>{c}</b> })}</span>
              <span className="flex border-t border-divider pt-2 text-center text-wa-link"><span className="flex-1">{ty('previewApprove')}</span><span className="flex-1">{ty('previewOpen')}</span></span>
            </div>
          </div>
          <p className="m-0 text-[13px] text-slate">{ty('previewNote')}</p>
        </AsideCard>
      }
    >
      {noPhone && (
        <AttentionBar
          icon={<WarningIcon size={16} />}
          action={<Link href={`/${tenant}/settings/profile#phone`} className={cn(relRowBtn, 'no-underline')}>{ty('addNumber')}</Link>}
        >
          <b className="font-semibold">{ty('whatsappOff')}</b> <span className="text-slate-strong">{ty('whatsappOffText')}</span>
        </AttentionBar>
      )}
      <section className="overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)]">
        <div role="row" className={cn(GRID, 'h-10 bg-surface-sunken px-6 text-[12px] font-semibold tracking-[0.06em] text-slate uppercase max-sm:px-4 max-sm:text-[10px] max-sm:tracking-normal')}>
          <span>{ty('notifyWhen')}</span>
          {CHANNELS.map((c) => <span key={c} className="truncate text-center">{ty(`channelShort.${c}`)}</span>)}
        </div>
        {groups.map((g) => (
          <div key={g.id} role="rowgroup">
            <div className="px-6 pb-1 pt-4 text-[13px] font-semibold">{ty(`groups.${g.id}`)}</div>
            {g.types.map(({ type }) => (
              <div key={type} role="row" className={cn(GRID, 'min-h-12 border-t border-divider px-6 py-1')}>
                <span className="flex min-w-0 flex-col">
                  <span className="text-[14px]">{label(type)}</span>
                  {ty.has(`hints.${typeKey(type)}`) && <span className="text-[12px] text-slate">{ty(`hints.${typeKey(type)}`)}</span>}
                </span>
                {CHANNELS.map((c) => (
                  <CheckCell
                    key={c}
                    on={value(type, c)}
                    disabled={c === 'whatsapp' && noPhone && !value(type, c)}
                    label={t('toggle', { type: label(type), channel: t(`channels.${c}`) })}
                    onChange={(v) => setMatrix((m) => ({ ...m, [key(type, c)]: v }))}
                  />
                ))}
              </div>
            ))}
          </div>
        ))}
        <div className="h-3" />
      </section>

      <SettingsCard>
        <SettingsBlock title={ty('quiet')} description={ty('quietHint')}>
          <ToggleRow title={ty('quietTitle', { from: quiet.from, to: quiet.to })} hint={quiet.weekends ? ty('quietWeekends') : undefined} checked={quiet.on} onChange={(on) => setQuietEdit((q) => ({ ...q, on }))} />
          {quiet.on && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <LabelledSelect label={ty('quietFrom')} value={quiet.from} options={hourOpts} onValueChange={(from) => setQuietEdit((q) => ({ ...q, from }))} />
                <LabelledSelect label={ty('quietTo')} value={quiet.to} options={hourOpts} onValueChange={(to) => setQuietEdit((q) => ({ ...q, to }))} />
              </div>
              <ToggleRow title={ty('weekends')} checked={quiet.weekends} onChange={(weekends) => setQuietEdit((q) => ({ ...q, weekends }))} />
            </>
          )}
          <ToggleRow title={ty('urgent')} hint={ty('urgentHint')} checked={quiet.urgent} onChange={(urgent) => setQuietEdit((q) => ({ ...q, urgent }))} />
        </SettingsBlock>
        <SettingsBlock title={ty('summary')} description={ty('summaryHint')}>
          <ToggleRow title={ty('summaryTitle')} hint={ty('summaryOnHint')} checked={summaryNow.on} onChange={(on) => setSummaryEdit((s) => ({ ...s, on }))} />
          {summaryNow.on && (
            <LabelledSelect label={ty('summaryAt')} hint={ty('summaryAtHint')} value={HOURS[summaryNow.hour] ?? HOURS[7]!} options={hourOpts} onValueChange={(h) => setSummaryEdit((s) => ({ ...s, hour: Number(h.slice(0, 2)) }))} />
          )}
        </SettingsBlock>
        <SettingsBlock title={ty('device')} description={ty('deviceHint')}>
          {push === 'unsupported' ? (
            <p className="m-0 text-[14px] text-slate">{t('pushUnsupported')}</p>
          ) : push === 'denied' ? (
            <p className="m-0 text-[14px] text-status-critical-text">{t('pushDenied')}</p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Pill tone={push === 'subscribed' ? 'jade' : 'neutral'}>{push === 'subscribed' ? ty('pushOn', { browser }) : ty('pushOff', { browser })}</Pill>
              <button type="button" className={relRowBtn} onClick={() => void togglePush()}>
                <NotificationsIcon size={16} />
                {push === 'subscribed' ? ty('turnOffPush') : ty('turnOnPush')}
              </button>
            </div>
          )}
        </SettingsBlock>
      </SettingsCard>
      <SaveBar dirty={dirty} saving={busy} onSave={() => void save()} onDiscard={() => { setMatrix({}); setQuietEdit({}); setSummaryEdit({}); }} summary={summary} />
    </SettingsPage>
  );
}
