/** Maps Kasuwa field metadata to Zapier input fields and back. Zapier inputs are flat; composites use `field__sub` keys. */

export type FieldMeta = {
  apiName: string; label: string; type: string; isSystem: boolean; isNullable: boolean; isActive: boolean; description?: string | null;
  options?: { value: string; label: string }[] | null; settings?: Record<string, unknown> | null;
};
export type ObjectMeta = { apiName: string; labelSingular: string; labelPlural: string; isActive: boolean; fields: FieldMeta[] };

export type ZapierField = {
  key: string; label: string; type?: 'string' | 'text' | 'integer' | 'number' | 'boolean' | 'datetime' | 'password'; required?: boolean;
  list?: boolean; choices?: Record<string, string>; helpText?: string; altersDynamicFields?: boolean;
};

/** Never writable through an action: ids, audit columns, computed and file fields. */
const SKIP_TYPES = new Set(['ACTOR', 'POSITION', 'FORMULA', 'FILES', 'RICH_TEXT', 'MORPH_RELATION', 'RAW_JSON', 'ARRAY']);
const COMPOSITE: Record<string, { subs: [string, string, ZapierField['type']?][] }> = {
  FULL_NAME: { subs: [['firstName', 'First name'], ['lastName', 'Last name']] },
  EMAILS: { subs: [['primaryEmail', 'Email']] },
  PHONES: { subs: [['primaryPhoneNumber', 'Phone'], ['primaryPhoneCallingCode', 'Calling code']] },
  LINKS: { subs: [['primaryLinkUrl', 'URL'], ['primaryLinkLabel', 'Link label']] },
  CURRENCY: { subs: [['amount', 'Amount', 'number'], ['currencyCode', 'Currency code']] },
  ADDRESS: { subs: [['street1', 'Street'], ['city', 'City'], ['lga', 'LGA'], ['state', 'State'], ['postcode', 'Postcode'], ['country', 'Country']] },
};

const choices = (f: FieldMeta): Record<string, string> | undefined =>
  f.options?.length ? Object.fromEntries(f.options.map((o) => [o.value, o.label])) : undefined;

export function writableFields(obj: ObjectMeta): FieldMeta[] {
  return obj.fields.filter((f) => f.isActive && !f.isSystem && !SKIP_TYPES.has(f.type));
}

/** Zapier input fields for creating or updating a record of `obj`. */
export function inputFieldsFor(obj: ObjectMeta, mode: 'create' | 'update'): ZapierField[] {
  const out: ZapierField[] = [];
  for (const f of writableFields(obj)) {
    const required = mode === 'create' && !f.isNullable;
    const comp = COMPOSITE[f.type];
    if (comp) {
      comp.subs.forEach(([sub, label, type], i) => out.push({ key: `${f.apiName}__${sub}`, label: `${f.label}: ${label}`, type: type ?? 'string', required: required && i === 0 }));
      continue;
    }
    const base: ZapierField = { key: f.apiName, label: f.label, required, helpText: f.description ?? undefined };
    switch (f.type) {
      case 'NUMBER': base.type = f.settings?.kind === 'int' || f.settings?.kind === 'bigint' ? 'integer' : 'number'; break;
      case 'RATING': base.type = 'integer'; break;
      case 'NUMERIC': base.type = 'string'; break;
      case 'BOOLEAN': base.type = 'boolean'; break;
      case 'DATE': case 'DATE_TIME': base.type = 'datetime'; break;
      case 'MULTI_SELECT': base.list = true; base.choices = choices(f); break;
      case 'SELECT': base.choices = choices(f); break;
      case 'RELATION': base.helpText = `${f.description ?? ''} Paste the id of the related record.`.trim(); break;
      default: base.type = 'string';
    }
    out.push(base);
  }
  return out;
}

const isBlank = (v: unknown) => v === undefined || v === null || v === '';

/** Builds the JSON body the records API expects from Zapier's flat input. Blank values are dropped. */
export function buildRecordBody(obj: ObjectMeta, input: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const f of writableFields(obj)) {
    const comp = COMPOSITE[f.type];
    if (comp) {
      const sub = (k: string) => input[`${f.apiName}__${k}`];
      if (!comp.subs.some(([k]) => !isBlank(sub(k)))) continue;
      switch (f.type) {
        case 'FULL_NAME': body[f.apiName] = { firstName: String(sub('firstName') ?? ''), lastName: String(sub('lastName') ?? '') }; break;
        case 'EMAILS': body[f.apiName] = { primaryEmail: String(sub('primaryEmail')), additionalEmails: [] }; break;
        case 'PHONES': body[f.apiName] = { primaryPhoneNumber: String(sub('primaryPhoneNumber') ?? ''), ...(isBlank(sub('primaryPhoneCallingCode')) ? {} : { primaryPhoneCallingCode: String(sub('primaryPhoneCallingCode')) }), additionalPhones: [] }; break;
        case 'LINKS': body[f.apiName] = { primaryLinkUrl: String(sub('primaryLinkUrl') ?? ''), ...(isBlank(sub('primaryLinkLabel')) ? {} : { primaryLinkLabel: String(sub('primaryLinkLabel')) }), secondaryLinks: [] }; break;
        case 'CURRENCY': {
          const major = Number(sub('amount'));
          if (Number.isNaN(major)) throw new Error(`${f.label}: amount must be a number`);
          body[f.apiName] = { amountMinor: String(Math.round(major * 100)), currencyCode: String(sub('currencyCode') ?? 'NGN').toUpperCase() };
          break;
        }
        default: {
          const v: Record<string, unknown> = {};
          for (const [k] of comp.subs) if (!isBlank(sub(k))) v[k] = String(sub(k));
          body[f.apiName] = v;
        }
      }
      continue;
    }
    const raw = input[f.apiName];
    if (isBlank(raw) || (Array.isArray(raw) && raw.length === 0)) continue;
    switch (f.type) {
      case 'NUMBER': case 'RATING': body[f.apiName] = Number(raw); break;
      case 'BOOLEAN': body[f.apiName] = raw === true || String(raw).toLowerCase() === 'true' || raw === 'yes'; break;
      case 'DATE': body[f.apiName] = String(raw).slice(0, 10); break;
      case 'DATE_TIME': body[f.apiName] = new Date(String(raw)).toISOString(); break;
      case 'MULTI_SELECT': body[f.apiName] = Array.isArray(raw) ? raw.map(String) : String(raw).split(',').map((s) => s.trim()).filter(Boolean); break;
      default: body[f.apiName] = raw;
    }
  }
  return body;
}

/** Flattens a record into the shape Zapier shows (composites become `field__sub` keys; primary values first). */
export function flattenRecord(obj: ObjectMeta | null, record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const byName = new Map((obj?.fields ?? []).map((f) => [f.apiName, f]));
  for (const [k, v] of Object.entries(record)) {
    const f = byName.get(k);
    const comp = f ? COMPOSITE[f.type] : undefined;
    if (comp && v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const [sub] of comp.subs) if (sub !== 'amount') out[`${k}__${sub}`] = o[sub] ?? null;
      if (f!.type === 'CURRENCY') { out[`${k}__amount`] = o.amountMinor === undefined ? null : Number(o.amountMinor) / 100; out[`${k}__currencyCode`] = o.currencyCode ?? null; }
    } else if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = JSON.stringify(v);
    } else out[k] = v;
  }
  return out;
}
