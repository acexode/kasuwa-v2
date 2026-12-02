/** What a member's profile card says about languages and working hours, as the router reads it. Pure, for tests. */
export type RoutingProfile = {
  languages?: string[];
  workingHours?: { days?: 'weekdays' | 'everyday' | 'weekends'; from?: string; to?: string };
};

/** Agent skills plus the languages the member lists on their profile (conversation language is matched as a skill). */
export function skillsWithLanguages(skills: string[], profile: RoutingProfile | null | undefined): string[] {
  return [...new Set([...skills, ...(profile?.languages ?? [])])];
}

const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };

/** Local weekday (0 = Sunday) and minute of day in an IANA zone; falls back to UTC for an unknown zone. */
function localParts(now: Date, timeZone: string): { day: number; min: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { day, min: Number(get('hour')) * 60 + Number(get('minute')) };
}

/**
 * True when the member is inside their stated working hours (in their own time zone). A profile with no hours, or with
 * only some of them, never blocks routing: the router treats "unset" as always available. Overnight shifts
 * (from > to) run past midnight and count against the day they start.
 */
export function withinWorkingHours(profile: RoutingProfile | null | undefined, timeZone: string, now: Date = new Date()): boolean {
  const wh = profile?.workingHours;
  if (!wh?.from || !wh.to) return true;
  const { day, min } = localParts(now, timeZone);
  const from = minutes(wh.from);
  const to = minutes(wh.to);
  const dayOk = (d: number) => (wh.days === 'everyday' ? true : wh.days === 'weekends' ? d === 0 || d === 6 : d >= 1 && d <= 5);
  if (from === to) return dayOk(day);
  if (from < to) return dayOk(day) && min >= from && min < to;
  // Overnight: evening part belongs to today, early-morning part to yesterday's shift.
  return (min >= from && dayOk(day)) || (min < to && dayOk((day + 6) % 7));
}
