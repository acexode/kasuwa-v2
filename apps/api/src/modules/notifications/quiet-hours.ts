export type QuietSettings = { on?: boolean; from?: string; to?: string; weekends?: boolean; urgent?: boolean };

const minutes = (hhmm: string | undefined, fallback: number): number => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

/** Types that may break through quiet hours when the member allows urgent items. */
export const isUrgentType = (type: string): boolean => type.startsWith('approval.') || type === 'call.missed';

/**
 * True when push and WhatsApp alerts should wait: inside the member's quiet window (which may cross midnight) or,
 * when asked, anywhere on a weekend, in the member's own time zone. In-app and email never wait.
 */
export function isQuietNow(q: QuietSettings | undefined, timeZone: string, type: string, now: Date = new Date()): boolean {
  if (!q?.on) return false;
  if (q.urgent !== false && isUrgentType(type)) return false;
  let weekday = 'Mon';
  let minute = 0;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    weekday = get('weekday');
    minute = Number(get('hour')) * 60 + Number(get('minute'));
  } catch { return false; }
  if (q.weekends && (weekday === 'Sat' || weekday === 'Sun')) return true;
  const from = minutes(q.from, 21 * 60);
  const to = minutes(q.to, 7 * 60);
  if (from === to) return false;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}
