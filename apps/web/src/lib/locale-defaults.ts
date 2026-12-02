import { formatDate, formatDateTime, formatNumber, formatTime, numLocale, NUMBER_LOCALES, type FormatOptions } from './format';

/**
 * Many pages call `date.toLocaleString()` / `n.toLocaleString()` / `new Intl.*Format()` directly. Rather than editing
 * every feature's logic, the built-ins honour the user's experience preferences (time zone, 12/24h, date order,
 * number separators). With no locale the user's UI locale is used too. Technical locales (ISO keys such as en-CA)
 * are left alone. New code should use `useFormat()`.
 */
type Native = { dtl: Date['toLocaleString']; dtld: Date['toLocaleDateString']; dtlt: Date['toLocaleTimeString']; ntl: number['toLocaleString'] };

let native: Native | null = null;
let current: () => FormatOptions = () => ({});

/** Locales used for machine-readable keys, never for display. */
const TECHNICAL = new Set(['en-CA', 'sv-SE', 'en-US-u-nu-latn']);
const isTechnical = (l: unknown) => typeof l === 'string' && TECHNICAL.has(l);

const timeFlags = (o: FormatOptions): Intl.DateTimeFormatOptions => ({ ...(o.timeZone ? { timeZone: o.timeZone } : {}), ...(o.timeFormat === '12h' ? { hour12: true } : o.timeFormat === '24h' ? { hour12: false } : {}) });
const hasFields = (x?: Intl.DateTimeFormatOptions) => !!x && Object.keys(x).length > 0;
const hasTime = (x?: Intl.DateTimeFormatOptions) => !!x && (x.timeStyle !== undefined || x.hour !== undefined || x.minute !== undefined);
/** Defaults only fill gaps: an explicit hour12/hourCycle/timeZone in the call wins. */
const withDefaults = (opts: Intl.DateTimeFormatOptions | undefined, o: FormatOptions): Intl.DateTimeFormatOptions => {
  const f = timeFlags(o);
  const out: Intl.DateTimeFormatOptions = { ...opts };
  if (f.timeZone && out.timeZone === undefined) out.timeZone = f.timeZone;
  if (f.hour12 !== undefined && hasTime(opts) && out.hour12 === undefined && out.hourCycle === undefined) out.hour12 = f.hour12;
  return out;
};
const explicitNumberLocale = (loc: Intl.LocalesArgument, o: FormatOptions) => (o.numberFormat && o.numberFormat !== 'auto' && !isTechnical(loc) ? NUMBER_LOCALES[o.numberFormat] : loc);

/** Drop-in for `new Intl.DateTimeFormat(locale, opts)` that applies the user's time zone, 12/24h and date order. */
export function userDateTimeFormat(locale?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const o = current();
  if (isTechnical(locale)) return new Intl.DateTimeFormat(locale, opts);
  const base = new Intl.DateTimeFormat(locale ?? o.locale, withDefaults(opts, o));
  const style = opts?.dateStyle;
  const orderable = o.dateFormat && o.dateFormat !== 'auto' && (style === 'short' || style === 'medium' || style === 'long') && !opts?.timeZone;
  if (!orderable) return base;
  const fo: FormatOptions = { ...o, locale: typeof locale === 'string' ? locale : o.locale };
  // `format` is a prototype getter, so wrap rather than assign; the other methods pass through.
  const format = (d?: Date | number) => (opts?.timeStyle ? formatDateTime(d ?? new Date(), { ...fo, style: style === 'long' ? 'medium' : style }) : formatDate(d ?? new Date(), { ...fo, style }));
  return {
    format,
    formatToParts: (d?: Date | number) => base.formatToParts(d),
    formatRange: (a: Date | number, b: Date | number) => base.formatRange(a, b),
    formatRangeToParts: (a: Date | number, b: Date | number) => base.formatRangeToParts(a, b),
    resolvedOptions: () => base.resolvedOptions(),
  } as Intl.DateTimeFormat;
}

/** Drop-in for `new Intl.NumberFormat(locale, opts)` that applies the user's separators. */
export function userNumberFormat(locale?: Intl.LocalesArgument, opts?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const o = current();
  return new Intl.NumberFormat(explicitNumberLocale(locale ?? numLocale(o), o), opts);
}

/** Installs the wrappers (idempotent) and returns an uninstaller. `get` is read on every call, so it always sees fresh preferences. */
export function installLocaleDefaults(get: () => FormatOptions): () => void {
  if (native) uninstall();
  current = get;
  const d = Date.prototype;
  const n = Number.prototype;
  const saved: Native = { dtl: d.toLocaleString, dtld: d.toLocaleDateString, dtlt: d.toLocaleTimeString, ntl: n.toLocaleString };
  native = saved;
  const ok = (t: Date) => !Number.isNaN(t.getTime());

  d.toLocaleString = function (this: Date, locales?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
    if (!ok(this) || isTechnical(locales)) return saved.dtl.call(this, locales, opts);
    const o = get();
    if (locales !== undefined) return saved.dtl.call(this, locales, withDefaults(hasFields(opts) ? opts : { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }, o));
    return hasFields(opts) ? saved.dtl.call(this, o.locale, withDefaults(opts, o)) : formatDateTime(this, o);
  };
  d.toLocaleDateString = function (this: Date, locales?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
    if (!ok(this) || isTechnical(locales)) return saved.dtld.call(this, locales, opts);
    const o = get();
    if (locales !== undefined) return saved.dtld.call(this, locales, withDefaults(opts, o));
    return hasFields(opts) ? saved.dtld.call(this, o.locale, withDefaults(opts, o)) : formatDate(this, { ...o, style: 'short' });
  };
  d.toLocaleTimeString = function (this: Date, locales?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
    if (!ok(this) || isTechnical(locales)) return saved.dtlt.call(this, locales, opts);
    const o = get();
    if (locales !== undefined) return saved.dtlt.call(this, locales, withDefaults(hasFields(opts) ? opts : { hour: 'numeric', minute: 'numeric', second: 'numeric' }, o));
    return hasFields(opts) ? saved.dtlt.call(this, o.locale, withDefaults(opts, o)) : formatTime(this, o);
  };
  n.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, opts?: Intl.NumberFormatOptions) {
    if (isTechnical(locales)) return saved.ntl.call(this, locales, opts);
    const o = get();
    if (locales !== undefined) return saved.ntl.call(this, explicitNumberLocale(locales, o), opts);
    if (!opts) return formatNumber(Number(this), { ...o, maximumFractionDigits: 3 });
    return saved.ntl.call(this, numLocale(o), opts);
  };
  return uninstall;
}

function uninstall() {
  if (!native) return;
  Date.prototype.toLocaleString = native.dtl;
  Date.prototype.toLocaleDateString = native.dtld;
  Date.prototype.toLocaleTimeString = native.dtlt;
  Number.prototype.toLocaleString = native.ntl;
  native = null;
  current = () => ({});
}
