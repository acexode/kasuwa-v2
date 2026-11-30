'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Banner } from '@kasuwa/ui';
import { useMyProfile } from '@/features/settings/profile/use-profile';
import { usePreferences, type Channel } from './use-notifications';

/** Notification types the app emits today; other streams' types appear as they register (shown by their `type` key). */
export const KNOWN_TYPES = ['mention', 'task.assigned', 'task.reminder', 'forecast.lock_reminder'] as const;
/** Message keys cannot contain dots, so `task.assigned` is looked up as `task_assigned`. */
export const typeKey = (type: string): string => type.replace(/\./g, '_');
export const CHANNELS: Channel[] = ['in_app', 'web_push', 'email', 'whatsapp'];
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
