import { call, loadObject, loadObjects, type Bundle, type Z } from './client';
import { buildRecordBody, flattenRecord, inputFieldsFor, type ZapierField } from './fields';

type ObjectInput = { object: string; event?: 'created' | 'updated' | 'deleted' } & Record<string, unknown>;

const objectField: ZapierField & { dynamic: string } = {
  key: 'object', label: 'Object', required: true, altersDynamicFields: true, dynamic: 'objects.apiName.labelPlural',
  helpText: 'The kind of record, for example Companies or People.',
};

// ---- authentication ------------------------------------------------------------------------

const authentication = {
  type: 'custom',
  fields: [
    { key: 'apiKey', label: 'API key', type: 'password', required: true, helpText: 'Create one in Kasuwa under Settings, API keys.' },
    { key: 'tenant', label: 'Workspace', required: true, helpText: 'Your workspace address, the part after kasuwa.dev/' },
    { key: 'baseUrl', label: 'Server URL', required: false, helpText: `Leave empty for the hosted service.` },
  ],
  test: async (z: Z, bundle: Bundle) => call(z, bundle, 'GET', '/metadata/objects'),
  connectionLabel: '{{bundle.inputData.tenant}}',
};

// ---- triggers -------------------------------------------------------------------------------

/** Hidden trigger that feeds the "Object" dropdown. */
const objectsTrigger = {
  key: 'objects', noun: 'Object', display: { label: 'Objects', description: 'Lists the objects in your workspace.', hidden: true },
  operation: {
    perform: async (z: Z, bundle: Bundle) => (await loadObjects(z, bundle)).map((o) => ({ id: o.apiName, apiName: o.apiName, labelPlural: o.labelPlural })),
  },
};

const eventLabels = { created: 'created', updated: 'updated', deleted: 'deleted' } as const;

const recordTrigger = {
  key: 'record', noun: 'Record',
  display: { label: 'Record Event', description: 'Triggers when a record is created, updated or deleted.' },
  operation: {
    type: 'hook',
    inputFields: [
      objectField,
      { key: 'event', label: 'Event', required: true, choices: eventLabels as Record<string, string>, helpText: 'What happened to the record.' },
    ],
    performSubscribe: async (z: Z, bundle: Bundle<ObjectInput>) => {
      const res = await call<{ data: { id: string } }>(z, bundle, 'POST', '/apps/hooks', {
        body: { targetUrl: bundle.targetUrl, event: `record.${bundle.inputData.event}`, object: bundle.inputData.object, source: 'zapier' },
      });
      return { id: res.data.id };
    },
    performUnsubscribe: async (z: Z, bundle: Bundle<ObjectInput>) => {
      const id = bundle.subscribeData?.id;
      if (!id) return {};
      await call(z, bundle, 'DELETE', `/apps/hooks/${id}`);
      return { ok: true };
    },
    /** Kasuwa posts `{ type, object, recordId, data: { record | after } }`; Zapier gets one flat record. */
    parsePayload: (z: Z, bundle: Bundle<ObjectInput> & { cleanedRequest: { type: string; object: string; recordId: string; createdAt: string; data: { record?: Record<string, unknown>; after?: Record<string, unknown>; before?: Record<string, unknown> } } }) => {
      const p = bundle.cleanedRequest;
      const record = p.data.after ?? p.data.record ?? p.data.before ?? {};
      return [{ ...flattenRecord(null, record), id: p.recordId, _event: p.type, _object: p.object, _at: p.createdAt }];
    },
    performList: async (z: Z, bundle: Bundle<ObjectInput>) => {
      const res = await call<{ data: Record<string, unknown>[] }>(z, bundle, 'GET', `/records/${encodeURIComponent(bundle.inputData.object)}`, { params: { limit: 3, sort: '-createdAt' } });
      const obj = await loadObject(z, bundle, bundle.inputData.object);
      return res.data.map((r) => ({ ...flattenRecord(obj, r), _event: `record.${bundle.inputData.event ?? 'created'}`, _object: bundle.inputData.object }));
    },
    sample: { id: '0192f2a0-0000-7000-8000-000000000001', _event: 'record.created', _object: 'company', name: 'Example Ltd', createdAt: '2026-11-27T10:00:00.000Z' },
  },
};

// ---- creates ---------------------------------------------------------------------------------

/** Fields change with the chosen object, so they are loaded from metadata at edit time. */
const dynamicFields = (mode: 'create' | 'update') => async (z: Z, bundle: Bundle<ObjectInput>): Promise<ZapierField[]> => {
  if (!bundle.inputData.object) return [];
  return inputFieldsFor(await loadObject(z, bundle, bundle.inputData.object), mode);
};

const createRecord = {
  key: 'create_record', noun: 'Record',
  display: { label: 'Create Record', description: 'Creates a record in any object.' },
  operation: {
    inputFields: [objectField, dynamicFields('create')],
    perform: async (z: Z, bundle: Bundle<ObjectInput>) => {
      const obj = await loadObject(z, bundle, bundle.inputData.object);
      const res = await call<{ data: Record<string, unknown> }>(z, bundle, 'POST', `/records/${obj.apiName}`, { body: buildRecordBody(obj, bundle.inputData) });
      return flattenRecord(obj, res.data);
    },
    sample: { id: '0192f2a0-0000-7000-8000-000000000001', name: 'Example Ltd' },
  },
};

const updateRecord = {
  key: 'update_record', noun: 'Record',
  display: { label: 'Update Record', description: 'Updates fields on an existing record. Empty fields are left unchanged.' },
  operation: {
    inputFields: [objectField, { key: 'id', label: 'Record ID', required: true }, dynamicFields('update')],
    perform: async (z: Z, bundle: Bundle<ObjectInput & { id: string }>) => {
      const obj = await loadObject(z, bundle, bundle.inputData.object);
      const body = buildRecordBody(obj, bundle.inputData);
      if (Object.keys(body).length === 0) throw new z.errors.HaltedError('Nothing to update: fill in at least one field.');
      const res = await call<{ data: Record<string, unknown> }>(z, bundle, 'PATCH', `/records/${obj.apiName}/${encodeURIComponent(bundle.inputData.id)}`, { body });
      return flattenRecord(obj, res.data);
    },
    sample: { id: '0192f2a0-0000-7000-8000-000000000001', name: 'Renamed Ltd' },
  },
};

const deleteRecord = {
  key: 'delete_record', noun: 'Record',
  display: { label: 'Delete Record', description: 'Moves a record to the trash.' },
  operation: {
    inputFields: [objectField, { key: 'id', label: 'Record ID', required: true }],
    perform: async (z: Z, bundle: Bundle<ObjectInput & { id: string }>) => {
      await call(z, bundle, 'DELETE', `/records/${encodeURIComponent(bundle.inputData.object)}/${encodeURIComponent(bundle.inputData.id)}`);
      return { id: bundle.inputData.id, deleted: true };
    },
    sample: { id: '0192f2a0-0000-7000-8000-000000000001', deleted: true },
  },
};

// ---- search ----------------------------------------------------------------------------------

const findRecord = {
  key: 'find_record', noun: 'Record',
  display: { label: 'Find Record', description: 'Finds a record by the value of one field.' },
  operation: {
    inputFields: [objectField, { key: 'field', label: 'Field', required: true, helpText: 'API name of the field, for example name or domainName.primaryLinkUrl' }, { key: 'value', label: 'Value', required: true }],
    perform: async (z: Z, bundle: Bundle<ObjectInput & { field: string; value: string }>) => {
      const { object, field, value } = bundle.inputData;
      const res = await call<{ data: Record<string, unknown>[] }>(z, bundle, 'POST', `/records/${encodeURIComponent(object)}/query`, { body: { filter: { [field]: { eq: value } }, limit: 5 } });
      const obj = await loadObject(z, bundle, object);
      return res.data.map((r) => flattenRecord(obj, r));
    },
    sample: { id: '0192f2a0-0000-7000-8000-000000000001', name: 'Example Ltd' },
  },
};

export const app = {
  version: '0.1.0',
  platformVersion: '17.0.0',
  authentication,
  beforeRequest: [
    (request: { headers: Record<string, string> }, _z: Z, bundle: Bundle) => {
      request.headers['Authorization'] = `Bearer ${bundle.authData.apiKey}`;
      request.headers['X-Kasuwa-Tenant'] = bundle.authData.tenant;
      return request;
    },
  ],
  triggers: { objects: objectsTrigger, record: recordTrigger },
  creates: { create_record: createRecord, update_record: updateRecord, delete_record: deleteRecord },
  searches: { find_record: findRecord },
};
