'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { CheckIcon, LockIcon, StarIcon, WebchatIcon, cn } from '@kasuwa/ui';
import { useConsentOfPerson, useContactProfile, type ConsentStanding } from './contact360-api';

type Tone = 'neutral' | 'jade' | 'champagne';
const TONE: Record<Tone, string> = { neutral: 'bg-divider text-slate-strong', jade: 'bg-jade-tint text-jade-text', champagne: 'bg-champagne-tint text-champagne-text' };

/** The 24px status chip of the contact header: 3px radius, 12px medium text, an optional 12px drawing. */
export function StatusChip({ tone = 'neutral', icon, children, title, className }: { tone?: Tone; icon?: ReactNode; children: ReactNode; title?: string; className?: string }) {
  return <span title={title} className={cn('inline-flex h-6 flex-none items-center gap-1 whitespace-nowrap rounded-tag px-2 text-[12px] font-medium', TONE[tone], className)}>{icon}{children}</span>;
}

/** Pure: the contact opted in to WhatsApp when the latest ledger row of any purpose on that channel is a grant. */
export function whatsappOptedIn(standing: ConsentStanding[] | undefined): boolean {
  return !!standing?.some((s) => s.channel === 'WHATSAPP' && s.status === 'GRANTED');
}

/** Pure: the year of an ISO date, null when it is not one. */
export function yearOf(date: string | null | undefined): number | null {
  const y = date ? new Date(date).getUTCFullYear() : NaN;
  return Number.isFinite(y) ? y : null;
}

/** West African languages are written the way their speakers write them (the design says "Prefers Yorùbá"), whatever the viewer's language. */
const NATIVE: Record<string, string> = { yo: 'Yorùbá', ig: 'Igbo', ha: 'Hausa', pcm: 'Naijá' };

/** "Yorùbá" for `yo`; other languages in the viewer's own language. Falls back to the code when the runtime does not know it. */
export function languageName(code: string, locale: string): string {
  const native = NATIVE[code.toLowerCase().split('-')[0]!];
  if (native) return native;
  try {
    const n = new Intl.DisplayNames([locale], { type: 'language' }).of(code);
    return n && n !== code ? n.charAt(0).toLocaleUpperCase(locale) + n.slice(1) : code;
  } catch {
    return code;
  }
}

/** The VIP badge next to the contact name. */
export function VipBadge({ personId }: { personId: string }) {
  const t = useTranslations('contact360.chips');
  const profile = useContactProfile(personId);
  if (!profile.data?.vip) return null;
  return <StatusChip tone="jade" className="ml-1">{t('vip')}</StatusChip>;
}

/** Customer since, DND, WhatsApp opt-in and language: each chip only where the data exists. */
export function ContactChips({ personId }: { personId: string }) {
  const t = useTranslations('contact360.chips');
  const locale = useLocale();
  const profile = useContactProfile(personId);
  const consent = useConsentOfPerson(personId);
  const since = yearOf(profile.data?.customerSince);
  const dnd = profile.data?.dnd === true;
  const wa = whatsappOptedIn(consent.data?.standing);
  const lang = profile.data?.language;
  if (!since && !dnd && !wa && !lang) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2 max-md:mt-1" role="list" aria-label={t('label')}>
      {since && <span role="listitem"><StatusChip icon={<StarIcon size={12} strokeWidth={2} aria-hidden />}>{t('customerSince', { year: since })}</StatusChip></span>}
      {dnd && <span role="listitem"><StatusChip tone="champagne" title={t('dndHint')} icon={<LockIcon size={12} strokeWidth={2} aria-hidden />}>{t('dnd')}</StatusChip></span>}
      {wa && <span role="listitem"><StatusChip tone="jade" icon={<CheckIcon size={12} strokeWidth={2} aria-hidden />}>{t('whatsappOptIn')}</StatusChip></span>}
      {lang && <span role="listitem"><StatusChip icon={<WebchatIcon size={12} strokeWidth={2} aria-hidden />}>{t('language', { language: languageName(lang, locale) })}</StatusChip></span>}
    </div>
  );
}
