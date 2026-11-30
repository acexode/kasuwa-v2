/**
 * Marketing-automation contracts (W4-4): segment rules, journey and sequence definitions, form fields.
 * Shared so the API validates what the web builders write.
 */
import { z } from 'zod';
import { FORM_FIELD_TYPES, JOURNEY_STEP_TYPES, SEQUENCE_STEP_KINDS } from './light';

export { FORM_FIELD_TYPES, JOURNEY_STEP_TYPES, SEQUENCE_STEP_KINDS, validateJourney } from './light';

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

/** One AND-ed group of conditions. A segment with several groups is the union (OR) of them. */
export const SegmentGroup = z.object({
  filter: filterJson.default({}),
  related: z.array(SegmentRelated).max(10).default([]),
  activity: z.array(SegmentActivity).max(10).default([]),
});
export type SegmentGroup = z.infer<typeof SegmentGroup>;

export const SegmentRules = z.object({
  filter: filterJson.default({}),
  related: z.array(SegmentRelated).max(10).default([]),
  activity: z.array(SegmentActivity).max(10).default([]),
  /** When present the groups decide membership and the top-level filter, related and activity are ignored. */
  groups: z.array(SegmentGroup).max(10).default([]),
  /** Channel used for the consent check that flags members as not contactable. */
  channel: z.enum(['email', 'whatsapp', 'sms']).default('email'),
});
export type SegmentRules = z.infer<typeof SegmentRules>;

// ---- journeys -----------------------------------------------------------------------------------------------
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

// ---- sequences ----------------------------------------------------------------------------------------------
export const SequenceStep = z.object({
  kind: z.enum(SEQUENCE_STEP_KINDS),
  /** Days to wait after the previous step (0 on the first step means immediately). */
  delayDays: z.number().min(0).max(365).default(0),
  subject: z.string().optional(),
  body: z.string().optional(),
  template: z.object({ name: z.string(), language: z.string().default('en'), params: z.array(z.string()).optional() }).optional(),
  title: z.string().optional(),
  /** A short name for the step card (WhatsApp and SMS steps have no subject). */
  name: z.string().max(120).optional(),
});
export type SequenceStep = z.infer<typeof SequenceStep>;

export const SequenceSettings = z.object({
  /** Max messages sent per tick (minute) by this sequence. */
  throttlePerMinute: z.number().int().min(1).max(1000).default(30),
  /** Per connected mailbox, per UTC day. */
  dailyLimitPerMailbox: z.number().int().min(1).max(10000).default(100),
  /** Local quiet hours, e.g. 21:00-07:00 in the given time zone. */
  quietHours: z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/), timeZone: z.string().default('Africa/Lagos') }).optional(),
  /** Only send inside this local window (e.g. 08:00-18:00, weekdays). Steps outside it wait for the next opening. */
  sendWindow: z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/), timeZone: z.string().default('Africa/Lagos'), weekdaysOnly: z.boolean().default(true),
    /** Days the window is open, 0 = Sunday to 6 = Saturday. When set it wins over `weekdaysOnly`. */
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional() }).optional(),
  /** A reply on any channel stops the cadence (default on). */
  stopOnReply: z.boolean().default(true),
  /** Stop when the person books a meeting after being enrolled. */
  stopOnMeeting: z.boolean().default(false),
  /** Stop when the person's deal is won or lost. */
  stopOnDealClosed: z.boolean().default(false),
});
export type SequenceSettings = z.infer<typeof SequenceSettings>;

// ---- forms --------------------------------------------------------------------------------------------------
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
  /** Short note under the field on the page, and the greyed example inside it. */
  helper: z.string().max(300).optional(),
  placeholder: z.string().max(120).optional(),
});
export type FormField = z.infer<typeof FormField>;

/** Who a form submission creates (Dynamics-style audience). Forms that never set it follow their `target`: contact forms create a contact, the rest a lead. */
export const FORM_AUDIENCES = ['lead', 'contact', 'lead_and_contact'] as const;
export type FormAudience = (typeof FORM_AUDIENCES)[number];
export const LAWFUL_BASES = ['CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'VITAL_INTERESTS', 'PUBLIC_TASK', 'LEGITIMATE_INTEREST'] as const;
export type LawfulBasis = (typeof LAWFUL_BASES)[number];

/** The notice shown on the form. It is the lawful basis for PROCESSING the data; permission to communicate comes only from consent checkboxes. */
export const FormPrivacyNotice = z.object({
  lawfulBasis: z.enum(LAWFUL_BASES),
  version: z.string().max(100).optional(),
  text: z.string().max(4000).optional(),
});
export type FormPrivacyNotice = z.infer<typeof FormPrivacyNotice>;

export const FormSettings = z.object({
  successMessage: z.string().default('Thank you!'),
  audience: z.enum(FORM_AUDIENCES).optional(),
  privacyNotice: FormPrivacyNotice.optional(),
  redirectUrl: z.string().url().optional(),
  /** Registration forms: the marketing event the submission registers for. */
  eventId: z.string().uuid().optional(),
  captcha: z.object({ provider: z.enum(['turnstile', 'hcaptcha', 'recaptcha']) }).optional(),
  /** What the form is for, shown in the forms list. A form with an `eventId` is always an event registration. */
  purpose: z.enum(['lead_capture', 'survey']).optional(),
  /** The page's own look in the live preview (the form's brand, not the workspace's). */
  brand: z.object({
    eyebrow: z.string().max(80).optional(),
    headline: z.string().max(120).optional(),
    button: z.string().max(60).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  }).optional(),
});
export type FormSettings = z.infer<typeof FormSettings>;

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
