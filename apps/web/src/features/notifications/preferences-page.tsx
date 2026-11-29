'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Banner, Button, Checkbox, Skeleton } from '@kasuwa/ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { notify } from '@/shell/notify';
import { disablePush, enablePush, pushStatus, type PushStatus } from './push';
import { usePreferences, useSetPreference, type Channel } from './use-notifications';
import { LoadError } from '@/shell/load-error';

/** Notification types the app emits today; other streams' types appear as they register (shown by their `type` key). */
export const KNOWN_TYPES = ['mention', 'task.assigned', 'task.reminder', 'forecast.lock_reminder'] as const;
/** Message keys cannot contain dots, so `task.assigned` is looked up as `task_assigned`. */
export const typeKey = (type: string): string => type.replace(/\./g, '_');
const CHANNELS: Channel[] = ['in_app', 'web_push', 'email', 'whatsapp'];
const DEFAULTS: Record<Channel, boolean> = { in_app: true, web_push: true, email: false, whatsapp: false };
/** Mirrors the server: these types start with more channels on. */
const TYPE_DEFAULTS: Record<string, Partial<Record<Channel, boolean>>> = { 'forecast.lock_reminder': { email: true, whatsapp: true } };

/** Pure: effective setting for (type, channel): type row, then wildcard row, then default. */
export function effective(prefs: { type: string; channel: Channel; enabled: boolean }[], type: string, channel: Channel): boolean {
  return prefs.find((p) => p.type === type && p.channel === channel)?.enabled ?? prefs.find((p) => p.type === '*' && p.channel === channel)?.enabled ?? TYPE_DEFAULTS[type]?.[channel] ?? DEFAULTS[channel];
}

/** True when WhatsApp is on for at least one notification type (explicitly, or by the default for that type). */
export function whatsappIsOn(prefs: { type: string; channel: Channel; enabled: boolean }[]): boolean {
  const extra = [...new Set(prefs.map((p) => p.type))].filter((x) => x !== '*');
  return [...new Set([...KNOWN_TYPES, ...extra])].some((type) => effective(prefs, type, 'whatsapp'));
}

/** Asks for a phone number when WhatsApp notifications are on but the profile has none. `link` is false on the profile page itself. */
export function PhonePrompt({ link = true }: { link?: boolean }) {
  const t = useTranslations('recordPage.notifications');
  const { tenant } = useParams<{ tenant: string }>();
  const prefs = usePreferences();
  const profile = useMyProfile();
  if (!prefs.data || !profile.data || profile.data.phone || !whatsappIsOn(prefs.data)) return null;
  return (
    <Banner tone="warning" action={link ? <Link className="text-sm font-semibold underline" href={`/${tenant}/settings/profile#phone`}>{t('phonePromptLink')}</Link> : undefined}>
      {t('phonePrompt')}
    </Banner>
  );
}

export function NotificationPreferencesPage() {
  const t = useTranslations('recordPage.notifications');
  const prefs = usePreferences();
  const set = useSetPreference();
  const [push, setPush] = useState<PushStatus>('unsupported');
  useEffect(() => void pushStatus().then(setPush).catch(() => setPush('unsupported')), []);

  if (prefs.error) return <LoadError error={prefs.error} onRetry={() => void prefs.refetch()} />;
  if (!prefs.data) return <Skeleton className="h-40 w-full" />;
  const data = prefs.data;
  const extra = [...new Set(data.map((p) => p.type))].filter((x) => x !== '*' && !(KNOWN_TYPES as readonly string[]).includes(x));
  const types = [...KNOWN_TYPES, ...extra];

  const toggleBrowserPush = async () => {
    try {
      if (push === 'subscribed') {
        await disablePush();
        setPush('granted');
      } else setPush(await enablePush());
    } catch (e) {
      notify.error(e);
    }
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-2">
      <h1 className="text-xl font-semibold">{t('preferencesTitle')}</h1>
      <PhonePrompt />
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-fg-muted">
            <th className="py-1 font-medium">{t('type')}</th>
            {CHANNELS.map((c) => <th key={c} className="py-1 font-medium">{t(`channels.${c}`)}</th>)}
          </tr>
        </thead>
        <tbody>
          {types.map((type) => (
            <tr key={type} className="border-t border-border">
              <td className="py-2">{t.has(`types.${typeKey(type)}`) ? t(`types.${typeKey(type)}`) : type}</td>
              {CHANNELS.map((c) => (
                <td key={c} className="py-2">
                  <Checkbox
                    aria-label={t('toggle', { type, channel: t(`channels.${c}`) })}
                    checked={effective(data, type, c)}
                    onCheckedChange={(v) => set.mutate({ type, channel: c, enabled: v === true })}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <section className="flex flex-col gap-2 rounded border border-border p-3">
        <h2 className="text-sm font-medium">{t('browserPush')}</h2>
        {push === 'unsupported' && <p className="text-sm text-fg-muted">{t('pushUnsupported')}</p>}
        {push === 'denied' && <Banner tone="warning">{t('pushDenied')}</Banner>}
        {(push === 'default' || push === 'granted' || push === 'subscribed') && (
          <div className="flex items-center gap-3">
            <Button size="sm" variant={push === 'subscribed' ? 'secondary' : 'primary'} onClick={toggleBrowserPush}>
              {push === 'subscribed' ? t('disablePush') : t('enablePush')}
            </Button>
            <span className="text-sm text-fg-muted">{push === 'subscribed' ? t('pushOn') : t('pushOff')}</span>
          </div>
        )}
      </section>
    </div>
  );
}
