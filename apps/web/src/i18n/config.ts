export const LOCALES = ['en', 'fr', 'pcm'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_COOKIE = 'kasuwa_locale';
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', fr: 'Français', pcm: 'Naijá (Pidgin)' };

const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi']);
/** Text direction for <html dir>. Add a language here and it flips the whole shell. */
export const dirFor = (locale: string): 'ltr' | 'rtl' => (RTL.has(locale.split('-')[0] ?? '') ? 'rtl' : 'ltr');

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);
