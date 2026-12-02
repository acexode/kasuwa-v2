'use client';

import { userDateTimeFormat } from '@/lib/locale-defaults';
import type { ReactNode } from 'react';
import { DropdownMenu, cn, type MenuItem } from '@kasuwa/ui';
import { MoreGlyph, moreBtnCls } from '@/features/settings/ws-ui';

/** Small pieces the Compliance and privacy pages share (settings-compliance design). Tokens only; every variant is a full class list. */

/** The design's card: 20px/24px padding, 16px title with a 13px line under it, an action on the right, rows divided by hairlines. */
export function CpCard({ title, sub, action, children, className, label }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} className={cn('flex min-w-0 flex-col gap-1 rounded-card bg-surface px-6 py-5 shadow-[0_0_0_1px_var(--k-ring)]', className)}>
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="m-0 text-[16px] font-semibold">{title}</h2>
          {sub ? <span className="text-[13px] text-slate">{sub}</span> : null}
        </span>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A list row inside a CpCard: hairline above, 14px of air. */
export const cpRow = 'flex items-center gap-4 border-t border-divider py-3.5 max-sm:flex-wrap';

/** The quiet line a card shows when its list is empty. */
export function CpEmpty({ children }: { children: ReactNode }) {
  return <p className="m-0 border-t border-divider py-4 text-[13px] text-slate">{children}</p>;
}

/** The "..." button at the end of a row, opening a small menu. */
export function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  return (
    <DropdownMenu
      align="end"
      trigger={
        <button type="button" aria-label={label} title={label} className={moreBtnCls}>
          <MoreGlyph />
        </button>
      }
      items={items}
    />
  );
}

/** Rounded table frame used inside cards (registers) and on the page (DND, requests): header row, body rows, optional footer line. */
export function TableFrame({ children, footer, className }: { children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <div role="table" className={cn('min-w-0 overflow-hidden rounded-card bg-surface shadow-[0_0_0_1px_var(--k-ring)] max-md:overflow-x-auto', className)}>
      <div className="max-md:min-w-[640px]">{children}</div>
      {footer ? <div className="px-5 py-3 text-[13px] text-slate">{footer}</div> : null}
    </div>
  );
}

/** The two-letter country code printed small beside a country name. */
export function CountryTag({ code, name }: { code: string | null; name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {code ? <span aria-hidden className="text-[10px] font-bold uppercase text-slate-strong">{code}</span> : null}
      <span className="truncate">{name}</span>
    </span>
  );
}

const COUNTRY_CODE = /^[A-Za-z]{2}$/;

/** A stored country (ISO code or a plain name) as a code and a display name in the user's language. */
export function countryParts(value: string, locale: string): { code: string | null; name: string } {
  if (!COUNTRY_CODE.test(value.trim())) return { code: null, name: value };
  const code = value.trim().toUpperCase();
  try {
    return { code, name: new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code };
  } catch {
    return { code, name: code };
  }
}

/** Time zone per country the quiet-hours rows show next to the name (the API stores the window, not the zone). */
export const COUNTRY_ZONE: Record<string, string> = {
  NG: 'Africa/Lagos', GH: 'Africa/Accra', KE: 'Africa/Nairobi', ZA: 'Africa/Johannesburg', TZ: 'Africa/Dar_es_Salaam', UG: 'Africa/Kampala',
  RW: 'Africa/Kigali', ET: 'Africa/Addis_Ababa', SN: 'Africa/Dakar', CI: 'Africa/Abidjan', EG: 'Africa/Cairo',
};

/** Zone abbreviations the designs use; Intl only knows them for a few locales, so the African zones are named here. */
const ZONE_ABBR: Record<string, string> = {
  'Africa/Lagos': 'WAT', 'Africa/Accra': 'GMT', 'Africa/Nairobi': 'EAT', 'Africa/Johannesburg': 'SAST', 'Africa/Dar_es_Salaam': 'EAT', 'Africa/Kampala': 'EAT',
  'Africa/Kigali': 'CAT', 'Africa/Addis_Ababa': 'EAT', 'Africa/Dakar': 'GMT', 'Africa/Abidjan': 'GMT', 'Africa/Cairo': 'EET',
};

/** Short zone label ("WAT") for a zone at the moment `at`. */
export function zoneLabel(zone: string, locale: string, at = new Date()): string {
  if (ZONE_ABBR[zone]) return ZONE_ABBR[zone]!;
  try {
    return userDateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? zone;
  } catch {
    return zone;
  }
}

/** "09:00" to minutes after midnight; anything unreadable is treated as the given fallback. */
export const minutesOf = (hhmm: string | undefined, fallback: number): number => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

/** "27 Nov" as the designs write a day; English uses the day-first form. */
export const dayMonth = (iso: string | Date, locale: string): string =>
  new Date(iso).toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'short' });
