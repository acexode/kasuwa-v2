import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, isLocale, LOCALE_COOKIE, type Locale } from './config';

type Messages = Record<string, unknown>;

const merge = (base: Messages, over: Messages): Messages => {
  const out: Messages = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const b = out[k];
    out[k] = v && typeof v === 'object' && b && typeof b === 'object' ? merge(b as Messages, v as Messages) : v;
  }
  return out;
};

/**
 * Catalogs live in messages/<locale>/<namespace>.json (one file per feature, so streams never conflict).
 * The file name is the top-level namespace. Missing locale files/keys fall back to `en`.
 */
const cache = new Map<Locale, Messages>();
function load(locale: Locale): Messages {
  const hit = cache.get(locale);
  if (hit && process.env.NODE_ENV === 'production') return hit;
  const dir = join(process.cwd(), 'messages', locale);
  let out: Messages = {};
  try {
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      out = { ...out, [f.slice(0, -5)]: JSON.parse(readFileSync(join(dir, f), 'utf8')) };
    }
  } catch {
    /* locale directory missing: fall back entirely to en */
  }
  cache.set(locale, out);
  return out;
}

async function resolveLocale(): Promise<Locale> {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  const accept = (await headers()).get('accept-language') ?? '';
  for (const part of accept.split(',')) {
    const tag = part.split(';')[0]?.trim().split('-')[0];
    if (isLocale(tag)) return tag;
  }
  return DEFAULT_LOCALE;
}

export default getRequestConfig(async () => {
  const locale = await resolveLocale();
  const messages = locale === DEFAULT_LOCALE ? load('en') : merge(load('en'), load(locale));
  return { locale, messages };
});
