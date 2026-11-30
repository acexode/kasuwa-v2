import type { FieldMetadata } from '@/lib/contracts';

/** What a reference field points at. Members and programmes are not records, so they have their own resolvers. */
export type RefTarget = { kind: 'record'; object: string } | { kind: 'member' } | { kind: 'programme' };

type Probe = Pick<FieldMetadata, 'type' | 'apiName' | 'relation' | 'settings'>;

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function fromName(name: string): RefTarget {
  if (name === 'tenantMember') return { kind: 'member' };
  if (name === 'programme') return { kind: 'programme' };
  return { kind: 'record', object: name };
}

export function refTarget(f: Probe): RefTarget | null {
  const rel = str((f.relation as { targetObject?: unknown } | null | undefined)?.targetObject);
  const setting = str((f.settings as { targetObject?: unknown } | null | undefined)?.targetObject);
  if (f.type === 'RELATION' && rel) return fromName(rel);
  if (f.type === 'UUID') {
    if (f.apiName === 'programmeId') return { kind: 'programme' };
    if (setting) return fromName(setting);
  }
  if (f.type === 'ARRAY' && setting && (f.settings as { itemType?: unknown } | null)?.itemType === 'UUID') return fromName(setting);
  return null;
}

export const targetKey = (t: RefTarget): string => (t.kind === 'record' ? `record:${t.object}` : t.kind);

/** Fields never shown in the record detail: plumbing the user cannot act on. */
const HIDDEN_ALWAYS = new Set(['id', 'position', 'deletedAt', 'createdBy', 'updatedBy', 'updatedAt']);

/** Fields of a record that belong in the "fields" card. `multiProgramme` keeps programmeId visible. */
export function detailFields(fields: FieldMetadata[], opts: { multiProgramme?: boolean; labelField?: string | null } = {}): FieldMetadata[] {
  return fields.filter((f) => {
    if (!f.isActive) return false;
    if (HIDDEN_ALWAYS.has(f.apiName)) return false;
    if (f.apiName === 'createdAt') return false; // shown in the header
    if (f.apiName === 'programmeId') return !!opts.multiProgramme;
    if (f.type === 'POSITION') return false;
    if (opts.labelField && f.apiName === opts.labelField) return false; // edited in the header
    return true;
  });
}

/** Fields offered by quick-create forms: writable, user-defined or standard, no plumbing. */
export const createFields = (fields: FieldMetadata[]): FieldMetadata[] => detailFields(fields).filter((f) => !f.isSystem && f.type !== 'FORMULA');
