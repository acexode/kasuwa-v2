import { formatDate, formatDateTime, formatNumber, formatTime, numLocale, type FormatOptions } from './format';

/**
 * Many older pages call `date.toLocaleString()` / `n.toLocaleString()` directly. Rather than editing every feature,
 * we make the no-locale form of those built-ins honour the user's experience preferences (locale, time zone, 12/24h,
 * date order, number separators). Calls that pass an explicit locale are never touched. New code should use `useFormat()`.
 */
type Native = { dtl: Date['toLocaleString']; dtld: Date['toLocaleDateString']; dtlt: Date['toLocaleTimeString']; ntl: number['toLocaleString'] };

let native: Native | null = null;

const timeFlags = (o: FormatOptions): Intl.DateTimeFormatOptions => ({ ...(o.timeZone ? { timeZone: o.timeZone } : {}), ...(o.timeFormat === '12h' ? { hour12: true } : o.timeFormat === '24h' ? { hour12: false } : {}) });
const hasFields = (x?: Intl.DateTimeFormatOptions) => !!x && Object.keys(x).length > 0;

/** Installs the wrappers (idempotent) and returns an uninstaller. `get` is read on every call, so it always sees fresh preferences. */
export function installLocaleDefaults(get: () => FormatOptions): () => void {
  if (native) uninstall();
  const d = Date.prototype;
  const n = Number.prototype;
  const saved: Native = { dtl: d.toLocaleString, dtld: d.toLocaleDateString, dtlt: d.toLocaleTimeString, ntl: n.toLocaleString };
  native = saved;
  const ok = (t: Date) => !Number.isNaN(t.getTime());

  d.toLocaleString = function (this: Date, locales?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
    if (locales !== undefined || !ok(this)) return saved.dtl.call(this, locales, opts);
    const o = get();
    return hasFields(opts) ? saved.dtl.call(this, o.locale, { ...timeFlags(o), ...opts }) : formatDateTime(this, o);
  };
  d.toLocaleDateString = function (this: Date, locales?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
    if (locales !== undefined || !ok(this)) return saved.dtld.call(this, locales, opts);
    const o = get();
    return hasFields(opts) ? saved.dtld.call(this, o.locale, { ...(o.timeZone ? { timeZone: o.timeZone } : {}), ...opts }) : formatDate(this, { ...o, style: 'short' });
  };
  d.toLocaleTimeString = function (this: Date, locales?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
    if (locales !== undefined || !ok(this)) return saved.dtlt.call(this, locales, opts);
    const o = get();
    return hasFields(opts) ? saved.dtlt.call(this, o.locale, { ...timeFlags(o), ...opts }) : formatTime(this, o);
  };
  n.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, opts?: Intl.NumberFormatOptions) {
    if (locales !== undefined) return saved.ntl.call(this, locales, opts);
    const o = get();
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
}
