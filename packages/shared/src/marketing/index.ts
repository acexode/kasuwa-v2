/**
 * Marketing-automation contracts (W4-4): segment rules, journey and sequence definitions, form fields.
 * Shared so the API validates what the web builders write.
 */
import { z } from 'zod';

const filterJson = z.record(z.string(), z.unknown());

// ---- segments -----------------------------------------------------------------------------------------------
export const SEGMENT_OBJECTS = ['person', 'lead'] as const;
export const ENGAGEMENT_EVENTS = ['email_opened', 'email_clicked', 'form_submitted', 'page_visited', 'event_registered'] as const;
export type EngagementEvent = (typeof ENGAGEMENT_EVENTS)[number];

export const SegmentRelated = z.object({
  /** Related object api name, e.g. `company` or `opportunity`. */
  object: z.string().min(1),
  /** `forward`: a relation field on the segment object points at the related object. `reverse`: a field on the related object points at the member. */
  direction: z.enum(['forward', 'reverse']),
  /** The relation field (on the segment object for forward, on the related object for reverse). */
  via: z.string().min(1),
  filter: filterJson,
  /** `any`: at least one related record matches. `none`: no related record matches. */
  match: z.enum(['any', 'none']).default('any'),
});
export type SegmentRelated = z.infer<typeof SegmentRelated>;

export const SegmentActivity = z.object({
  kind: z.enum(ENGAGEMENT_EVENTS),
  withinDays: z.number().int().min(1).max(730).default(30),
  min: z.number().int().min(1).default(1),
  /** `has`: did it at least `min` times. `lacks`: did not. */
  mode: z.enum(['has', 'lacks']).default('has'),
});

export const SegmentRules = z.object({
  filter: filterJson.default({}),
  related: z.array(SegmentRelated).max(10).default([]),
  activity: z.array(SegmentActivity).max(10).default([]),
  /** Channel used for the consent check that flags members as not contactable. */
  channel: z.enum(['email', 'whatsapp', 'sms']).default('email'),
});
export type SegmentRules = z.infer<typeof SegmentRules>;

// ---- journeys -----------------------------------------------------------------------------------------------
export const JOURNEY_STEP_TYPES = [
  'send_email', 'send_whatsapp', 'send_sms', 'wait', 'wait_until_event', 'branch', 'update_field', 'add_to_list', 'notify_owner',
] as const;
export type JourneyStepType = (typeof JOURNEY_STEP_TYPES)[number];

export const JourneyCondition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('engagement'), event: z.enum(ENGAGEMENT_EVENTS), withinHours: z.number().int().min(1).optional(), stepId: z.string().optional() }),
  z.object({ kind: z.literal('field'), filter: filterJson }),
  z.object({ kind: z.literal('score'), min: z.number().int() }),
]);
export type JourneyCondition = z.infer<typeof JourneyCondition>;

export const JourneyStep = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(JOURNEY_STEP_TYPES),
  settings: z.record(z.string(), z.unknown()).default({}),
  /** Next step; null or absent ends the journey. Unused for `branch` (see yes/no). For `wait_until_event` it is taken when the event happens. */
  next: z.string().nullable().optional(),
  yes: z.string().nullable().optional(),
  no: z.string().nullable().optional(),
  /** `wait_until_event` only: step taken on timeout (null ends the journey as completed). */
  timeoutNext: z.string().nullable().optional(),
  condition: JourneyCondition.optional(),
  /** Canvas position, ignored by the engine. */
  x: z.number().optional(),
  y: z.number().optional(),
});
export type JourneyStep = z.infer<typeof JourneyStep>;

export const JourneyDefinition = z.object({ start: z.string().nullable(), steps: z.array(JourneyStep).max(100) });
export type JourneyDefinition = z.infer<typeof JourneyDefinition>;

export const JourneyEntry = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('segment'), segmentId: z.string().uuid() }),
  z.object({ kind: z.literal('form'), formId: z.string().uuid() }),
  z.object({ kind: z.literal('event'), event: z.enum(ENGAGEMENT_EVENTS) }),
  z.object({ kind: z.literal('manual') }),
]);
export type JourneyEntry = z.infer<typeof JourneyEntry>;

/** Goal / exit criteria: the journey ends for a contact as soon as this holds (checked before each step). */
export const JourneyGoal = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('segment'), segmentId: z.string().uuid() }),
  z.object({ kind: z.literal('field'), filter: filterJson }),
  z.object({ kind: z.literal('engagement'), event: z.enum(ENGAGEMENT_EVENTS) }),
]);
export type JourneyGoal = z.infer<typeof JourneyGoal>;

/** Returns human-readable problems; empty means the graph is valid. */
export function validateJourney(def: JourneyDefinition): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const s of def.steps) {
    if (ids.has(s.id)) errors.push(`Duplicate step id "${s.id}"`);
    ids.add(s.id);
  }
  const ref = (from: string, to: string | null | undefined, label: string) => {
    if (to && !ids.has(to)) errors.push(`Step "${from}" ${label} points at unknown step "${to}"`);
  };
  if (def.steps.length > 0 && (!def.start || !ids.has(def.start))) errors.push('The journey has no valid start step');
  for (const s of def.steps) {
    ref(s.id, s.next, 'next');
    ref(s.id, s.yes, 'yes');
    ref(s.id, s.no, 'no');
    ref(s.id, s.timeoutNext, 'timeout');
    if (s.type === 'branch' && !s.condition) errors.push(`Branch "${s.id}" needs a condition`);
    if (s.type === 'wait' && !(Number(s.settings.minutes) > 0 || Number(s.settings.hours) > 0 || Number(s.settings.days) > 0)) errors.push(`Wait "${s.id}" needs a duration`);
    if (s.type === 'wait_until_event' && !s.settings.event) errors.push(`Wait-until-event "${s.id}" needs an event`);
  }
  // A cycle is only allowed when it passes through a wait, otherwise the engine would spin.
  const byId = new Map(def.steps.map((s) => [s.id, s]));
  const waits = new Set(['wait', 'wait_until_event']);
  const succ = (s: JourneyStep) => [s.next, s.yes, s.no, s.timeoutNext].filter((x): x is string => !!x && byId.has(x));
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    const s = byId.get(id)!;
    if (waits.has(s.type)) return false;
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    const hit = succ(s).some(visit);
    state.set(id, 2);
    return hit;
  };
  for (const s of def.steps) if (visit(s.id)) { errors.push('The journey loops without a wait step'); break; }
  return errors;
}

// ---- sequences ----------------------------------------------------------------------------------------------
export const SEQUENCE_STEP_KINDS = ['email', 'whatsapp', 'sms', 'call_task', 'manual_task'] as const;
export const SequenceStep = z.object({
  kind: z.enum(SEQUENCE_STEP_KINDS),
  /** Days to wait after the previous step (0 on the first step means immediately). */
  delayDays: z.number().min(0).max(365).default(0),
  subject: z.string().optional(),
  body: z.string().optional(),
  template: z.object({ name: z.string(), language: z.string().default('en'), params: z.array(z.string()).optional() }).optional(),
  title: z.string().optional(),
});
export type SequenceStep = z.infer<typeof SequenceStep>;

export const SequenceSettings = z.object({
  /** Max messages sent per tick (minute) by this sequence. */
  throttlePerMinute: z.number().int().min(1).max(1000).default(30),
  /** Per connected mailbox, per UTC day. */
  dailyLimitPerMailbox: z.number().int().min(1).max(10000).default(100),
  /** Local quiet hours, e.g. 21:00-07:00 in the given time zone. */
  quietHours: z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/), timeZone: z.string().default('Africa/Lagos') }).optional(),
});
export type SequenceSettings = z.infer<typeof SequenceSettings>;

// ---- forms --------------------------------------------------------------------------------------------------
export const FORM_FIELD_TYPES = ['text', 'email', 'phone', 'textarea', 'select', 'checkbox', 'hidden', 'consent'] as const;
export const FormField = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
  label: z.string().min(1).max(200),
  type: z.enum(FORM_FIELD_TYPES),
  required: z.boolean().default(false),
  /** `firstName`, `lastName`, `fullName`, `email`, `phone`, `company`, `jobTitle`, `city`, or `custom` (kept in the submission only). */
  mapTo: z.string().default('custom'),
  options: z.array(z.string()).optional(),
  /** consent fields: what the box grants. */
  consent: z.object({ channel: z.enum(['email', 'whatsapp', 'sms']), purpose: z.string().default('marketing') }).optional(),
});
export type FormField = z.infer<typeof FormField>;

export const FormSettings = z.object({
  successMessage: z.string().default('Thank you!'),
  redirectUrl: z.string().url().optional(),
  /** Registration forms: the marketing event the submission registers for. */
  eventId: z.string().uuid().optional(),
  captcha: z.object({ provider: z.enum(['turnstile', 'hcaptcha', 'recaptcha']) }).optional(),
});
export type FormSettings = z.infer<typeof FormSettings>;

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
