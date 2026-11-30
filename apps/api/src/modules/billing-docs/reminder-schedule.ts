export type ReminderChannel = 'whatsapp' | 'email';
export type ReminderStep = { id: string; offsetDays: number; channel: ReminderChannel };
export type ReminderSchedule = { enabled: boolean; sendHour: number; steps: ReminderStep[] };

/** Offsets are days from the due date: negative before, 0 on the day, positive after. */
export const DEFAULT_SCHEDULE: ReminderSchedule = {
  enabled: true,
  sendHour: 9,
  steps: [
    { id: 'before-3', offsetDays: -3, channel: 'whatsapp' },
    { id: 'due', offsetDays: 0, channel: 'email' },
    { id: 'late-7', offsetDays: 7, channel: 'whatsapp' },
    { id: 'late-14', offsetDays: 14, channel: 'email' },
  ],
};

const DAY = 86_400_000;
/** A step that was missed by more than this (job down, schedule edited) is skipped rather than sent late. */
export const CATCH_UP_MS = 36 * 3_600_000;

/** Reads a stored or submitted schedule, repairing what it can; anything unusable falls back to the defaults. */
export function normaliseSchedule(input: unknown): ReminderSchedule {
  if (!input || typeof input !== 'object') return DEFAULT_SCHEDULE;
  const i = input as { enabled?: unknown; sendHour?: unknown; steps?: unknown };
  const hour = Number(i.sendHour);
  const steps = Array.isArray(i.steps)
    ? i.steps.flatMap((s, n) => {
        const x = s as { id?: unknown; offsetDays?: unknown; channel?: unknown };
        const off = Number(x.offsetDays);
        if (!Number.isInteger(off) || off < -60 || off > 180 || (x.channel !== 'whatsapp' && x.channel !== 'email')) return [];
        return [{ id: typeof x.id === 'string' && x.id ? x.id.slice(0, 40) : `step-${n}-${off}`, offsetDays: off, channel: x.channel as ReminderChannel }];
      })
    : DEFAULT_SCHEDULE.steps;
  const seen = new Set<string>();
  const unique = steps.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true))).slice(0, 12);
  return { enabled: i.enabled !== false, sendHour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9, steps: unique.sort((a, b) => a.offsetDays - b.offsetDays) };
}

const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** The instant at which `hour:00` on the local calendar day `date` happens in `timeZone`. */
export function zonedInstant(date: string, hour: number, timeZone: string): Date {
  const wall = Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  let tz = timeZone;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { tz = 'UTC'; }
  const offsetAt = (t: number): number => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(t / 1000) * 1000;
  };
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  return new Date(t);
}

export type PlanInput = { schedule: ReminderSchedule; dueDate: string; issueDate: string | null; sentStepIds: ReadonlySet<string>; timeZone: string };
export type PlannedStep = { step: ReminderStep; at: Date };

/** Every unsent step with its send time, soonest first. Steps that fall on or before the issue day never apply. */
export function plan(i: PlanInput): PlannedStep[] {
  const due = i.dueDate.slice(0, 10);
  return i.schedule.steps
    .filter((s) => !i.sentStepIds.has(s.id))
    .filter((s) => !i.issueDate || addDays(due, s.offsetDays) > i.issueDate.slice(0, 10))
    .map((step) => ({ step, at: zonedInstant(addDays(due, step.offsetDays), i.schedule.sendHour, i.timeZone) }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Steps due now and not stale, oldest first. The caller sends the last and marks the rest skipped, so a customer never gets a burst after downtime. */
export function dueNow(i: PlanInput, now: Date): PlannedStep[] {
  return plan(i).filter((p) => p.at.getTime() <= now.getTime() && now.getTime() - p.at.getTime() <= CATCH_UP_MS);
}

/** The next step to go out, or null. A step already past but still inside the catch-up window counts (the job sends it within the hour). */
export function nextStep(i: PlanInput, now: Date): PlannedStep | null {
  return plan(i).find((p) => p.at.getTime() > now.getTime() - CATCH_UP_MS) ?? null;
}

/** "Before due", "On due date", "7 days late" as a stable key plus count, for the UI to translate. */
export const stepKind = (offsetDays: number): { kind: 'before' | 'on' | 'late'; days: number } =>
  offsetDays < 0 ? { kind: 'before', days: -offsetDays } : offsetDays === 0 ? { kind: 'on', days: 0 } : { kind: 'late', days: offsetDays };

/** Message copy for the WhatsApp template and the email. WhatsApp text is the approved template body; it must match what is submitted. */
export const INVOICE_REMINDER_TEMPLATE = {
  name: 'invoice_reminder',
  category: 'UTILITY',
  languages: {
    en: 'Hello {{1}}, a reminder that invoice {{2}} for {{3}} is due on {{4}}. You can view and pay it here: {{5}} Thank you.',
    fr: 'Bonjour {{1}}, un rappel : la facture {{2}} de {{3}} est due le {{4}}. Vous pouvez la consulter et la payer ici : {{5}} Merci.',
  },
} as const;
