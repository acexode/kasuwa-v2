import type { FieldType, SelectOption, RelationConfig } from '@kasuwa/shared';

export type FieldMeta = {
  id: string;
  universalId: string;
  apiName: string;
  label: string;
  description: string | null;
  icon: string | null;
  type: FieldType;
  isSystem: boolean;
  isCustom: boolean;
  isNullable: boolean;
  isUnique: boolean;
  defaultValue: unknown;
  options: SelectOption[] | null;
  settings: Record<string, unknown>;
  relation: (RelationConfig & Record<string, unknown>) | null;
  isActive: boolean;
  position: number;
};

export type ObjectMeta = {
  id: string;
  universalId: string;
  apiName: string;
  labelSingular: string;
  labelPlural: string;
  description: string | null;
  icon: string | null;
  isSystem: boolean;
  isCustom: boolean;
  isActive: boolean;
  programmeScoped: boolean;
  storage: 'table' | 'generic';
  tableName: string;
  labelIdentifierField: string | null;
  duplicateCriteria: unknown;
  fields: FieldMeta[];
};

export type MetadataSnapshot = {
  tenantId: string;
  version: number;
  objects: ObjectMeta[];
};

/** Lookup helpers over a snapshot (rebuilt per process; the snapshot itself is plain JSON). */
export class MetadataIndex {
  private readonly byName = new Map<string, ObjectMeta>();
  private readonly byId = new Map<string, ObjectMeta>();

  constructor(readonly snapshot: MetadataSnapshot) {
    for (const o of snapshot.objects) {
      this.byName.set(o.apiName, o);
      this.byId.set(o.id, o);
    }
  }

  get version(): number {
    return this.snapshot.version;
  }
  get objects(): ObjectMeta[] {
    return this.snapshot.objects;
  }
  object(apiName: string): ObjectMeta | undefined {
    return this.byName.get(apiName);
  }
  objectById(id: string): ObjectMeta | undefined {
    return this.byId.get(id);
  }
  field(objectApiName: string, fieldApiName: string): FieldMeta | undefined {
    return this.byName.get(objectApiName)?.fields.find((f) => f.apiName === fieldApiName);
  }
}

export const snakeCase = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Real column of a non-custom field (settings.column overrides the snake_case default). */
export function fieldColumn(f: FieldMeta): string {
  const override = f.settings?.column;
  return typeof override === 'string' ? override : snakeCase(f.apiName);
}

/** Custom fields live in a jsonb column (`custom` for table-backed objects, `data` for generic ones). */
export const fieldIsJson = (f: FieldMeta): boolean => f.isCustom;
export const jsonColumnOf = (o: Pick<ObjectMeta, 'storage'>): 'custom' | 'data' => (o.storage === 'generic' ? 'data' : 'custom');
