export type FieldKind = 'text' | 'number' | 'json' | 'code' | 'select' | 'bool' | 'textarea';
export type FieldSpec = { name: string; kind: FieldKind; options?: string[]; hint?: string };
export type StepSpec = { type: string; group: 'records' | 'messaging' | 'integration' | 'flow' | 'ai'; fields: FieldSpec[] };

/** Per-step settings forms. Third-party `ext.*` steps fall back to a raw JSON editor. */
export const STEP_CATALOG: StepSpec[] = [
  { type: 'create_record', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'data', kind: 'json' }] },
  { type: 'update_record', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'id', kind: 'text' }, { name: 'data', kind: 'json' }] },
  { type: 'delete_record', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'id', kind: 'text' }, { name: 'hard', kind: 'bool' }] },
  { type: 'upsert_record', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'match', kind: 'json' }, { name: 'data', kind: 'json' }] },
  { type: 'find_records', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'filter', kind: 'json' }, { name: 'limit', kind: 'number' }] },
  { type: 'pick_record', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'filter', kind: 'json' }, { name: 'strategy', kind: 'select', options: ['random', 'round_robin', 'load_balanced'] }, { name: 'loadObject', kind: 'text' }, { name: 'loadField', kind: 'text' }] },
  { type: 'send_email', group: 'messaging', fields: [{ name: 'to', kind: 'text' }, { name: 'subject', kind: 'text' }, { name: 'body', kind: 'textarea' }] },
  { type: 'create_task', group: 'messaging', fields: [{ name: 'title', kind: 'text' }, { name: 'body', kind: 'textarea' }, { name: 'dueAt', kind: 'text' }, { name: 'assigneeId', kind: 'text' }] },
  { type: 'notify_member', group: 'messaging', fields: [{ name: 'memberId', kind: 'text' }, { name: 'title', kind: 'text' }, { name: 'body', kind: 'text' }, { name: 'link', kind: 'text' }] },
  { type: 'http_request', group: 'integration', fields: [{ name: 'method', kind: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, { name: 'url', kind: 'text' }, { name: 'headers', kind: 'json' }, { name: 'body', kind: 'json' }] },
  { type: 'code', group: 'integration', fields: [{ name: 'code', kind: 'code', hint: 'Body of async main(input, ctx). Return a JSON value.' }, { name: 'input', kind: 'json' }] },
  { type: 'call_logic_function', group: 'integration', fields: [{ name: 'name', kind: 'text' }, { name: 'input', kind: 'json' }] },
  { type: 'filter', group: 'flow', fields: [{ name: 'filter', kind: 'json' }] },
  { type: 'if_else', group: 'flow', fields: [{ name: 'filter', kind: 'json' }] },
  { type: 'iterator', group: 'flow', fields: [{ name: 'items', kind: 'text', hint: 'e.g. {{steps.step_1.output.records}}' }] },
  { type: 'delay', group: 'flow', fields: [{ name: 'durationMs', kind: 'number' }, { name: 'until', kind: 'text' }] },
  { type: 'wait_for_event', group: 'flow', fields: [{ name: 'event', kind: 'text' }, { name: 'match', kind: 'json' }, { name: 'timeoutMs', kind: 'number' }] },
  { type: 'form', group: 'flow', fields: [{ name: 'fields', kind: 'json' }] },
  { type: 'approval', group: 'flow', fields: [{ name: 'object', kind: 'text' }, { name: 'recordId', kind: 'text' }, { name: 'processId', kind: 'text' }] },
  { type: 'ai_agent', group: 'ai', fields: [{ name: 'prompt', kind: 'textarea' }] },
  { type: 'ai_classify', group: 'ai', fields: [{ name: 'text', kind: 'text' }, { name: 'labels', kind: 'json' }] },
];

export const TRIGGER_CATALOG: StepSpec[] = [
  { type: 'record.created', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'filter', kind: 'json' }] },
  { type: 'record.updated', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'fields', kind: 'json', hint: '["stage"]' }, { name: 'filter', kind: 'json' }] },
  { type: 'record.deleted', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'filter', kind: 'json' }] },
  { type: 'record.upserted', group: 'records', fields: [{ name: 'object', kind: 'text' }, { name: 'filter', kind: 'json' }] },
  { type: 'manual', group: 'flow', fields: [{ name: 'object', kind: 'text' }, { name: 'availability', kind: 'select', options: ['global', 'single', 'bulk'] }, { name: 'label', kind: 'text' }] },
  { type: 'cron', group: 'flow', fields: [{ name: 'expression', kind: 'text', hint: '0 9 * * 1-5' }, { name: 'timeZone', kind: 'text' }] },
  { type: 'webhook', group: 'integration', fields: [{ name: 'requireApiKey', kind: 'bool' }] },
  { type: 'date_relative', group: 'flow', fields: [{ name: 'object', kind: 'text' }, { name: 'field', kind: 'text' }, { name: 'offsetDays', kind: 'number', hint: 'negative = before' }] },
  { type: 'form_submitted', group: 'flow', fields: [{ name: 'formId', kind: 'text' }] },
];

export const specFor = (type: string, trigger = false): StepSpec | undefined => (trigger ? TRIGGER_CATALOG : STEP_CATALOG).find((s) => s.type === type);
