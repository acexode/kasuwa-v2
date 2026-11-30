import type { FieldType } from '@kasuwa/shared';
import type { FieldMeta, MetadataSnapshot, ObjectMeta } from '../../core/metadata/metadata.types';

type Schema = Record<string, unknown>;

const obj = (properties: Record<string, Schema>, extra: Schema = {}): Schema => ({ type: 'object', properties, ...extra });
const str = (extra: Schema = {}): Schema => ({ type: 'string', ...extra });

const COMPOSITES: Partial<Record<FieldType, Schema>> = {
  CURRENCY: obj({ amountMinor: str({ pattern: '^-?\\d+$' }), currencyCode: str({ pattern: '^[A-Z]{3}$' }) }, { required: ['amountMinor', 'currencyCode'] }),
  ADDRESS: obj({ street1: str(), street2: str(), landmark: str(), city: str(), lga: str(), state: str(), postcode: str(), country: str(), lat: { type: 'number' }, lng: { type: 'number' } }),
  EMAILS: obj({ primaryEmail: str(), additionalEmails: { type: 'array', items: str() } }),
  PHONES: obj({ primaryPhoneNumber: str(), primaryPhoneCountryCode: str(), primaryPhoneCallingCode: str(), additionalPhones: { type: 'array', items: obj({ number: str(), countryCode: str(), callingCode: str() }) } }),
  LINKS: obj({ primaryLinkUrl: str(), primaryLinkLabel: str(), secondaryLinks: { type: 'array', items: obj({ url: str(), label: str() }) } }),
  FULL_NAME: obj({ firstName: str(), lastName: str() }),
  ACTOR: obj({ source: str(), id: str(), name: str() }),
  RICH_TEXT: obj({ blocknote: str(), markdown: str() }),
  MORPH_RELATION: obj({ object: str(), id: str({ format: 'uuid' }) }),
};

export function fieldSchema(f: FieldMeta): Schema {
  const nullable = f.isNullable ? { nullable: true } : {};
  switch (f.type) {
    case 'TEXT': case 'RICH_TEXT_PLAIN' as FieldType: return str(nullable);
    case 'NUMBER': return { type: f.settings?.kind === 'int' || f.settings?.kind === 'bigint' ? 'integer' : 'number', ...nullable };
    case 'RATING': case 'POSITION': return { type: 'number', ...nullable };
    case 'NUMERIC': return str({ pattern: '^-?\\d+(\\.\\d+)?$', ...nullable });
    case 'BOOLEAN': return { type: 'boolean', ...nullable };
    case 'DATE': return str({ format: 'date', ...nullable });
    case 'DATE_TIME': return str({ format: 'date-time', ...nullable });
    case 'UUID': case 'RELATION': return str({ format: 'uuid', ...nullable });
    case 'SELECT': return str({ ...(f.options ? { enum: f.options.map((o) => o.value) } : {}), ...nullable });
    case 'MULTI_SELECT': return { type: 'array', items: str(f.options ? { enum: f.options.map((o) => o.value) } : {}), ...nullable };
    case 'FILES': return { type: 'array', items: obj({ fileId: str(), label: str(), size: { type: 'integer' }, mimeType: str() }) };
    case 'ARRAY': return { type: 'array', items: {} };
    case 'FORMULA': return { readOnly: true, description: `Formula: ${String(f.settings?.expression ?? '')}` };
    default: return COMPOSITES[f.type] ?? { description: 'JSON value' };
  }
}

const READ_ONLY = new Set(['id', 'createdAt', 'updatedAt', 'deletedAt', 'createdBy', 'updatedBy']);

function objectSchemas(o: ObjectMeta) {
  const props: Record<string, Schema> = {};
  const writeProps: Record<string, Schema> = {};
  const required: string[] = [];
  for (const f of o.fields) {
    if (!f.isActive) continue;
    const s = fieldSchema(f);
    props[f.apiName] = { ...s, ...(f.description ? { description: f.description } : {}) };
    if (!READ_ONLY.has(f.apiName) && f.type !== 'FORMULA' && f.type !== 'POSITION') {
      writeProps[f.apiName] = s;
      if (!f.isNullable && f.isCustom && (f.defaultValue === null || f.defaultValue === undefined)) required.push(f.apiName);
    }
  }
  return {
    read: obj(props),
    write: obj(writeProps, required.length ? { required } : {}),
  };
}

/** OpenAPI 3.0 description of the records API for this tenant, including its custom objects and fields. */
export function buildTenantOpenApi(snapshot: MetadataSnapshot, serverUrl = '/api/v1'): Schema {
  const schemas: Record<string, Schema> = {
    Problem: obj({ type: str(), title: str(), status: { type: 'integer' }, detail: str(), errors: { type: 'array', items: obj({ field: str(), message: str() }) } }),
    PageInfo: obj({ endCursor: str({ nullable: true }), hasNextPage: { type: 'boolean' } }),
  };
  const paths: Record<string, unknown> = {};
  const problem = { description: 'Problem', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } } };
  const idParam = { name: 'id', in: 'path', required: true, schema: str({ format: 'uuid' }) };

  for (const o of snapshot.objects.filter((x) => x.isActive)) {
    const T = o.apiName.charAt(0).toUpperCase() + o.apiName.slice(1);
    const { read, write } = objectSchemas(o);
    schemas[T] = read;
    schemas[`${T}Input`] = write;
    schemas[`${T}List`] = obj({ data: { type: 'array', items: { $ref: `#/components/schemas/${T}` } }, pageInfo: { $ref: '#/components/schemas/PageInfo' }, totalCount: { type: 'integer' } });
    const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
    const one = { description: o.labelSingular, content: { 'application/json': { schema: obj({ data: ref(T) }) } } };
    const tag = [o.labelPlural];
    const body = (n: string) => ({ required: true, content: { 'application/json': { schema: ref(n) } } });

    paths[`/records/${o.apiName}`] = {
      get: {
        tags: tag, summary: `List ${o.labelPlural}`,
        parameters: ['filter', 'sort', 'cursor', 'limit', 'withDeleted'].map((n) => ({ name: n, in: 'query', schema: n === 'limit' ? { type: 'integer' } : str() })),
        responses: { 200: { description: 'Page', content: { 'application/json': { schema: ref(`${T}List`) } } }, 400: problem },
      },
      post: { tags: tag, summary: `Create ${o.labelSingular}`, requestBody: body(`${T}Input`), responses: { 201: one, 400: problem, 422: problem } },
    };
    paths[`/records/${o.apiName}/{id}`] = {
      get: { tags: tag, summary: `Get ${o.labelSingular}`, parameters: [idParam], responses: { 200: one, 404: problem } },
      patch: { tags: tag, summary: `Update ${o.labelSingular}`, parameters: [idParam], requestBody: body(`${T}Input`), responses: { 200: one, 400: problem, 412: problem, 422: problem } },
      delete: { tags: tag, summary: `Delete ${o.labelSingular} (soft; ?hard=true destroys)`, parameters: [idParam], responses: { 204: { description: 'Deleted' }, 404: problem } },
    };
    paths[`/records/${o.apiName}/batch`] = {
      post: { tags: tag, summary: `Create many ${o.labelPlural}`, requestBody: { required: true, content: { 'application/json': { schema: obj({ records: { type: 'array', items: ref(`${T}Input`) } }) } } }, responses: { 201: { description: 'Created' }, 400: problem } },
    };
    paths[`/records/${o.apiName}/duplicates`] = {
      post: { tags: tag, summary: `Find duplicate ${o.labelPlural}`, requestBody: { required: true, content: { 'application/json': { schema: obj({ id: str({ format: 'uuid' }), record: ref(`${T}Input`) }) } } }, responses: { 200: { description: 'Matches with scores' } } },
    };
    paths[`/records/${o.apiName}/merge`] = {
      post: { tags: tag, summary: `Merge ${o.labelPlural}`, requestBody: { required: true, content: { 'application/json': { schema: obj({ survivorId: str({ format: 'uuid' }), mergeIds: { type: 'array', items: str({ format: 'uuid' }) }, fieldPriority: { type: 'object', additionalProperties: str({ format: 'uuid' }) } }, { required: ['survivorId', 'mergeIds'] }) } } }, responses: { 200: { description: 'Merged' } } },
    };
  }
  paths['/graphql'] = { post: { tags: ['GraphQL'], summary: 'GraphQL endpoint (schema generated from the same metadata)', responses: { 200: { description: 'GraphQL response' } } } };
  paths['/search'] = { get: { tags: ['Search'], summary: 'Search across objects', parameters: [{ name: 'q', in: 'query', required: true, schema: str() }], responses: { 200: { description: 'Hits' } } } };

  return {
    openapi: '3.0.3',
    info: { title: 'Kasuwa tenant API', version: `metadata-v${snapshot.version}`, description: 'Generated from this workspace\'s data model, including custom objects and fields.' },
    servers: [{ url: serverUrl }],
    security: [{ bearer: [] }],
    paths,
    components: {
      schemas,
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, tenant: { type: 'apiKey', in: 'header', name: 'X-Kasuwa-Tenant' } },
    },
  };
}
