import { CronExpressionParser } from 'cron-parser';
import { evaluateFilter, type Filter } from '../shared';
import type { TriggerDefinition, TriggerRegistry } from '../engine/registry';

const recordTrigger = (type: 'created' | 'updated' | 'deleted' | 'upserted'): TriggerDefinition => ({
  type: `record.${type}`,
  matches(settings, event, now) {
    const evType = event.type.replace(/^record\./, '');
    const accepted = type === 'upserted' ? evType === 'created' || evType === 'updated' : evType === type;
    if (!accepted || event.object !== settings.object) return false;
    if (evType === 'updated' && Array.isArray(settings.fields) && settings.fields.length) {
      const changed = (event.payload.changedFields as string[] | undefined) ?? [];
      if (!settings.fields.some((f) => changed.includes(f as string))) return false;
    }
    const rec = evType === 'deleted' ? (event.payload.before ?? event.payload.record) : (event.payload.after ?? event.payload.record);
    return evaluateFilter(settings.filter as Filter | undefined, rec, now);
  },
  buildPayload: (e) => ({ type: e.type, object: e.object, recordId: e.recordId, record: e.payload.after ?? e.payload.record ?? e.payload.before, before: e.payload.before, changedFields: e.payload.changedFields ?? [] }),
});

const idMatch = (key: string): TriggerDefinition['matches'] => (settings, event) => settings[key] === undefined || event.payload[key] === settings[key];

export const builtinTriggers: TriggerDefinition[] = [
  recordTrigger('created'), recordTrigger('updated'), recordTrigger('deleted'), recordTrigger('upserted'),
  {
    type: 'manual',
    matches: (settings, event) => !settings.object || settings.object === event.object,
    buildPayload: (e) => ({ object: e.object, recordId: e.recordId, recordIds: e.payload.recordIds ?? (e.recordId ? [e.recordId] : []), record: e.payload.record }),
  },
  { type: 'cron', matches: () => true, buildPayload: (e) => ({ firedAt: e.payload.firedAt }) },
  { type: 'webhook', matches: () => true, buildPayload: (e) => ({ body: e.payload.body, headers: e.payload.headers }) },
  { type: 'form_submitted', matches: idMatch('formId'), buildPayload: (e) => ({ formId: e.payload.formId, values: e.payload.values }) },
  { type: 'date_relative', matches: () => true, buildPayload: (e) => ({ object: e.object, recordId: e.recordId, record: e.payload.record }) },
];

export function registerBuiltinTriggers(r: TriggerRegistry): void {
  for (const t of builtinTriggers) r.register(t);
}

/** Next cron fire time, evaluated in the tenant time zone. */
export function nextCronRun(expression: string, timeZone: string, from: Date): Date {
  return CronExpressionParser.parse(expression, { tz: timeZone, currentDate: from }).next().toDate();
}

/** Offset (ms) of `tz` from UTC at instant `at`. */
function tzOffsetMs(at: Date, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

export function startOfDayInZone(at: Date, tz: string): Date {
  const off = tzOffsetMs(at, tz);
  const local = new Date(at.getTime() + off);
  const midnightLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(midnightLocal - tzOffsetMs(new Date(midnightLocal - off), tz));
}

/**
 * "N days before/after <date field>": the daily sweep fires for records whose date falls on the
 * local calendar day `now - offsetDays` (offsetDays = -3 means 3 days before, so the field is 3 days ahead).
 */
export function dateRelativeFilter(settings: { field: string; offsetDays: number; filter?: Filter }, now: Date, tz: string): Filter {
  const today = startOfDayInZone(now, tz);
  const target = new Date(today.getTime() - settings.offsetDays * 86_400_000);
  const from = startOfDayInZone(new Date(target.getTime() + 3_600_000), tz);
  const to = new Date(startOfDayInZone(new Date(from.getTime() + 25 * 3_600_000), tz).getTime() - 1);
  const range: Filter = { [settings.field]: { between: [from.toISOString(), to.toISOString()] } };
  return settings.filter ? { and: [range, settings.filter] } : range;
}
