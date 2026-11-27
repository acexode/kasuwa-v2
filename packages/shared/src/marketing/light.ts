/**
 * Zod-free parts of the marketing contracts (constants and the journey graph check). The web builders import this
 * subpath (`@kasuwa/shared/marketing-light`) so pages that only need these do not ship the whole schema library.
 */
import type { JourneyDefinition, JourneyStep } from './index';

export const JOURNEY_STEP_TYPES = [
  'send_email', 'send_whatsapp', 'send_sms', 'wait', 'wait_until_event', 'branch', 'update_field', 'add_to_list', 'notify_owner',
] as const;
export type JourneyStepType = (typeof JOURNEY_STEP_TYPES)[number];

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

export const SEQUENCE_STEP_KINDS = ['email', 'whatsapp', 'sms', 'call_task', 'manual_task'] as const;

export const FORM_FIELD_TYPES = ['text', 'email', 'phone', 'textarea', 'select', 'checkbox', 'hidden', 'consent'] as const;
