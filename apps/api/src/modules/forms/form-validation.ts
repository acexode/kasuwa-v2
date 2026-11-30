import { FormField, UTM_KEYS } from '@kasuwa/shared';
import { z } from 'zod';
import { normalisePhone } from '../marketing/util';

export type FieldError = { field: string; message: string };
export type MappedLead = {
  firstName?: string; lastName?: string; email?: string; phone?: string; company?: string; jobTitle?: string; city?: string;
  extra: Record<string, unknown>;
};
export type ConsentGrant = { channel: 'email' | 'whatsapp' | 'sms'; purpose: string; label: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_TEXT = 2000;

export const parseFields = (raw: unknown): FormField[] => z.array(FormField).parse(raw ?? []);

/** Public form definition: nothing internal (mapping targets stay server-side). */
export function publicFields(fields: FormField[]) {
  return fields.map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required, options: f.options ?? [] }));
}

/**
 * Validates a submission against the form definition. Unknown keys are dropped (so a visitor cannot write arbitrary fields);
 * UTM values are only read from the fixed set of keys. Returns the lead input, granted consents and field errors.
 */
export function validateSubmission(fields: FormField[], data: Record<string, unknown>): { lead: MappedLead; consents: ConsentGrant[]; errors: FieldError[]; values: Record<string, unknown> } {
  const errors: FieldError[] = [];
  const lead: MappedLead = { extra: {} };
  const consents: ConsentGrant[] = [];
  const values: Record<string, unknown> = {};

  for (const f of fields) {
    if (f.type === 'hidden' && UTM_KEYS.includes(f.key as (typeof UTM_KEYS)[number])) continue; // handled as attribution, below
    const raw = data[f.key];
    if (f.type === 'consent' || f.type === 'checkbox') {
      const on = raw === true || raw === 'true' || raw === 'on' || raw === '1' || raw === 1;
      if (f.required && !on) errors.push({ field: f.key, message: 'This box must be ticked' });
      values[f.key] = on;
      if (on && f.type === 'consent' && f.consent) consents.push({ channel: f.consent.channel, purpose: f.consent.purpose, label: f.label });
      continue;
    }
    const text = typeof raw === 'string' ? raw.trim().slice(0, MAX_TEXT) : typeof raw === 'number' ? String(raw) : '';
    if (!text) {
      if (f.required) errors.push({ field: f.key, message: 'Required' });
      continue;
    }
    if (f.type === 'email' && !EMAIL.test(text)) { errors.push({ field: f.key, message: 'Enter a valid email address' }); continue; }
    let value: string = text;
    if (f.type === 'phone') {
      const p = normalisePhone(text, '234');
      if (!p) { errors.push({ field: f.key, message: 'Enter a valid phone number' }); continue; }
      value = p;
    }
    if (f.type === 'select' && f.options?.length && !f.options.includes(text)) { errors.push({ field: f.key, message: 'Pick one of the options' }); continue; }
    values[f.key] = value;
    switch (f.mapTo) {
      case 'firstName': lead.firstName = value; break;
      case 'lastName': lead.lastName = value; break;
      case 'fullName': {
        const [first, ...rest] = value.split(/\s+/);
        lead.firstName = first;
        lead.lastName = rest.join(' ');
        break;
      }
      case 'email': lead.email = value.toLowerCase(); break;
      case 'phone': lead.phone = value; break;
      case 'company': lead.company = value; break;
      case 'jobTitle': lead.jobTitle = value; break;
      case 'city': lead.city = value; break;
      default: lead.extra[f.key] = value;
    }
  }
  return { lead, consents, errors, values };
}

/** Only the five UTM keys, trimmed. */
export function utmFrom(data: Record<string, unknown>, utm?: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of UTM_KEYS) {
    const v = utm?.[k] ?? data[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  return out;
}
