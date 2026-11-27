import { PermissionFlag, validateFilterShape } from '@kasuwa/shared';
import { z } from 'zod';
import type { AiGateway } from '../gateway/gateway.service';
import { maskSensitiveFields } from '../gateway/redact';
import type { PermissionPort, RecordGateway, RecordData, ViewsPort, WebSearchPort, WorkflowPort } from '../ports';
import type { ToolRegistry } from './registry';

export type BuiltinDeps = {
  records: RecordGateway;
  permissions?: PermissionPort;
  views?: ViewsPort;
  workflows?: WorkflowPort;
  webSearch?: WebSearchPort;
  gateway: AiGateway;
};

const ObjectName = z.string().min(1).describe('Object api name, e.g. person, company, opportunity');

/** Registers the built-in CRM tools. Every call is checked against the actor's object permissions. */
export function registerBuiltinTools(reg: ToolRegistry, d: BuiltinDeps): void {
  const AI = PermissionFlag.AI;

  /** Strips sensitive fields (field metadata plus tenant list) before data reaches the model. */
  const mask = async (ctx: Parameters<RecordGateway['listObjects']>[0], object: string, data: unknown) => {
    const [objects, settings] = await Promise.all([d.records.listObjects(ctx), d.gateway.getSettings(ctx.tenantId)]);
    const sensitive = [...settings.sensitiveFields, ...(objects.find((o) => o.apiName === object)?.fields.filter((f) => f.sensitive).map((f) => f.apiName) ?? [])];
    return maskSensitiveFields(data, sensitive);
  };

  reg.register({
    name: 'list_objects',
    description: 'List the CRM objects the user can see, with their fields. Pass `object` to get one object only.',
    schema: z.object({ object: z.string().optional() }),
    kind: 'read',
    flag: AI,
    async execute(args, { ctx }) {
      const objects = await d.records.listObjects(ctx);
      const pick = args.object ? objects.filter((o) => o.apiName === args.object) : objects;
      return pick.map((o) => ({ object: o.apiName, label: o.label, fields: o.fields.map((f) => ({ name: f.apiName, label: f.label, type: f.type })) }));
    },
  });

  reg.register({
    name: 'search_records',
    description: 'Search CRM records by free text, optionally within one object, or filter one object with the filter DSL.',
    schema: z.object({ query: z.string().default(''), object: z.string().optional(), filter: z.record(z.string(), z.unknown()).optional(), limit: z.number().int().min(1).max(50).default(10) }),
    kind: 'read',
    flag: AI,
    async execute(args, { ctx }) {
      if (args.object) {
        await d.permissions?.assertObject(ctx, args.object, 'read');
        const rows = args.filter ? await d.records.query(ctx, args.object, { filter: args.filter, limit: args.limit }) : (await d.records.search(ctx, { query: args.query, object: args.object, limit: args.limit })).map((r) => r.record);
        return mask(ctx, args.object, rows);
      }
      const hits = await d.records.search(ctx, { query: args.query, limit: args.limit });
      const out: unknown[] = [];
      for (const h of hits) {
        try {
          await d.permissions?.assertObject(ctx, h.object, 'read');
        } catch {
          continue;
        }
        out.push({ object: h.object, record: await mask(ctx, h.object, h.record) });
      }
      return out;
    },
  });

  reg.register({
    name: 'get_record',
    description: 'Get one record by object and id.',
    schema: z.object({ object: ObjectName, id: z.string().uuid() }),
    kind: 'read',
    flag: AI,
    async execute({ object, id }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'read');
      const rec = await d.records.get(ctx, object, id);
      if (!rec) throw new Error(`${object} ${id} not found`);
      return mask(ctx, object, rec);
    },
  });

  // ---- the user's current view and selection ----------------------------------------------------------------

  reg.register({
    name: 'read_view',
    description: "List the records in the view the user is looking at, using the view's own filter, sort and search. Returns up to 50 rows plus the number the view shows.",
    schema: z.object({ limit: z.number().int().min(1).max(50).default(25) }),
    kind: 'read',
    flag: AI,
    async execute({ limit }, { ctx, viewContext }) {
      const v = viewContext?.view;
      if (!v) throw new Error('The user is not looking at a view');
      await d.permissions?.assertObject(ctx, v.object, 'read');
      const rows = await d.records.query(ctx, v.object, { filter: v.filter, sort: v.sort, limit });
      return { object: v.object, viewName: v.name ?? null, visibleCount: v.count ?? null, records: await mask(ctx, v.object, rows) };
    },
  });

  reg.register({
    name: 'read_records',
    description: 'Read several records of one object by id (up to 50). Use it for the rows the user selected.',
    schema: z.object({ object: ObjectName, ids: z.array(z.string().uuid()).min(1).max(50) }),
    kind: 'read',
    flag: AI,
    async execute({ object, ids }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'read');
      const out: unknown[] = [];
      for (const id of ids) {
        const rec = await d.records.get(ctx, object, id);
        if (rec) out.push(rec);
      }
      return mask(ctx, object, out);
    },
  });

  reg.register({
    name: 'suggest_filter',
    description:
      'Propose a filter for the view the user is looking at. Nothing is changed until the user presses Apply. Use the filter DSL: {"field":{"op":value}}, combined with and / or / not. Ops: eq, neq, gt, gte, lt, lte, in, nin, contains, notContains, startsWith, isEmpty, isNotEmpty, between, relative.',
    schema: z.object({ object: ObjectName, filter: z.record(z.string(), z.unknown()), summary: z.string().max(300).optional() }),
    kind: 'read',
    flag: AI,
    async execute({ object, filter, summary }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'read');
      const problems = validateFilterShape(filter);
      if (problems.length) throw new Error(`Invalid filter: ${problems.map((p) => `${p.path}: ${p.message}`).join('; ')}`);
      // Only fields this user can see on this object may appear, and never sensitive ones.
      const info = (await d.records.listObjects(ctx)).find((o) => o.apiName === object);
      if (!info) throw new Error(`Unknown object ${object}`);
      const allowed = new Set(info.fields.filter((f) => !f.sensitive).map((f) => f.apiName));
      const bad = new Set<string>();
      const walk = (f: unknown): void => {
        if (Array.isArray(f)) return f.forEach(walk);
        if (!f || typeof f !== 'object') return;
        for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
          if (k === 'and' || k === 'or' || k === 'not') walk(v);
          else if (!allowed.has(k.split('.')[0] as string)) bad.add(k);
        }
      };
      walk(filter);
      if (bad.size) throw new Error(`Unknown or unavailable fields: ${[...bad].join(', ')}`);
      return { kind: 'view_filter', object, filter, summary: summary ?? null };
    },
  });

  reg.register({
    name: 'bulk_update_records',
    description: 'Set the same field values on several records of one object (up to 500, for example the rows the user selected). Requires human approval with a preview.',
    schema: z.object({ object: ObjectName, ids: z.array(z.string().uuid()).min(1).max(500), data: z.record(z.string(), z.unknown()) }),
    kind: 'write',
    flag: AI,
    needsApproval: true,
    describe: (a) => `Update ${a.ids.length} ${a.object} record(s): ${JSON.stringify(a.data).slice(0, 160)}`,
    async execute({ object, ids, data }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'update');
      const failed: Array<{ id: string; error: string }> = [];
      let updated = 0;
      for (const id of ids) {
        try {
          await d.records.update(ctx, object, id, data);
          updated++;
        } catch (e) {
          failed.push({ id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { updated, failed };
    },
  });

  reg.register({
    name: 'create_record',
    description: 'Create a record. Requires human approval.',
    schema: z.object({ object: ObjectName, data: z.record(z.string(), z.unknown()) }),
    kind: 'write',
    flag: AI,
    needsApproval: true,
    describe: (a) => `Create ${a.object}: ${JSON.stringify(a.data).slice(0, 160)}`,
    async execute({ object, data }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'create');
      return d.records.create(ctx, object, data);
    },
  });

  reg.register({
    name: 'update_record',
    description: 'Update fields on a record. Requires human approval.',
    schema: z.object({ object: ObjectName, id: z.string().uuid(), data: z.record(z.string(), z.unknown()) }),
    kind: 'write',
    flag: AI,
    needsApproval: true,
    describe: (a) => `Update ${a.object} ${a.id}: ${JSON.stringify(a.data).slice(0, 160)}`,
    async execute({ object, id, data }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'update');
      return d.records.update(ctx, object, id, data);
    },
  });

  reg.register({
    name: 'delete_record',
    description: 'Delete (soft-delete) a record. Requires human approval.',
    schema: z.object({ object: ObjectName, id: z.string().uuid() }),
    kind: 'write',
    flag: AI,
    needsApproval: true,
    describe: (a) => `Delete ${a.object} ${a.id}`,
    async execute({ object, id }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'softDelete');
      await d.records.remove(ctx, object, id);
      return { deleted: true, object, id };
    },
  });

  reg.register({
    name: 'create_task',
    description: 'Create a task, optionally linked to a record. Requires human approval.',
    schema: z.object({ title: z.string().min(1), dueAt: z.string().optional(), body: z.string().optional(), target: z.object({ object: z.string(), id: z.string().uuid() }).optional() }),
    kind: 'write',
    flag: AI,
    needsApproval: true,
    describe: (a) => `Create task "${a.title}"`,
    async execute(a, { ctx }) {
      await d.permissions?.assertObject(ctx, 'task', 'create');
      return d.records.create(ctx, 'task', { title: a.title, dueAt: a.dueAt, body: a.body, target: a.target });
    },
  });

  reg.register({
    name: 'create_view',
    description: 'Create a saved view for an object with a filter and sort.',
    schema: z.object({ object: ObjectName, name: z.string().min(1), filter: z.record(z.string(), z.unknown()).optional(), sort: z.unknown().optional(), fields: z.array(z.string()).optional() }),
    kind: 'write',
    flag: AI,
    needsApproval: true,
    describe: (a) => `Create view "${a.name}" on ${a.object}`,
    async execute(a, { ctx }) {
      if (!d.views) throw new Error('Views are not available in this workspace');
      await d.permissions?.assertObject(ctx, a.object, 'read');
      return d.views.createView(ctx, a);
    },
  });

  reg.register({
    name: 'draft_email',
    description: 'Draft an email reply for a record or message. Returns text only; nothing is sent.',
    schema: z.object({ message: z.string().default(''), tone: z.enum(['friendly', 'formal', 'concise']).default('friendly'), target: z.object({ object: z.string(), id: z.string().uuid() }).optional() }),
    kind: 'read',
    flag: AI,
    async execute(a, { ctx }) {
      let context = '';
      if (a.target) {
        await d.permissions?.assertObject(ctx, a.target.object, 'read');
        const rec = await d.records.get(ctx, a.target.object, a.target.id);
        context = JSON.stringify(await mask(ctx, a.target.object, rec));
      }
      const r = await d.gateway.complete({ ctx, purpose: 'draft_email', tier: 'smart', prompt: { template: 'reply.draft', vars: { tone: a.tone, message: a.message, context, userName: ctx.actor.id } } });
      return { draft: r.text };
    },
  });

  reg.register({
    name: 'summarise_record',
    description: 'Summarise a record using its fields, timeline, notes and emails.',
    schema: z.object({ object: ObjectName, id: z.string().uuid() }),
    kind: 'read',
    flag: AI,
    async execute({ object, id }, { ctx }) {
      await d.permissions?.assertObject(ctx, object, 'read');
      const rec = await d.records.get(ctx, object, id);
      if (!rec) throw new Error(`${object} ${id} not found`);
      const timeline = await d.records.timeline(ctx, object, id);
      const context = JSON.stringify({ record: await mask(ctx, object, rec as RecordData), timeline: timeline.slice(0, 40) });
      const r = await d.gateway.complete({ ctx, purpose: 'summarise_record', tier: 'fast', prompt: { template: 'record.summary', vars: { object, context } } });
      return { summary: r.text };
    },
  });

  reg.register({
    name: 'run_workflow',
    description: 'Start a workflow by id with optional input.',
    schema: z.object({ workflowId: z.string().uuid(), input: z.record(z.string(), z.unknown()).optional() }),
    kind: 'write',
    flag: PermissionFlag.WORKFLOWS,
    needsApproval: true,
    describe: (a) => `Run workflow ${a.workflowId}`,
    async execute(a, { ctx }) {
      if (!d.workflows) throw new Error('Workflows are not available in this workspace');
      return d.workflows.run(ctx, a);
    },
  });

  reg.register({
    name: 'web_search',
    description: 'Search the web. Disabled unless a search provider is configured.',
    schema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(10).default(5) }),
    kind: 'read',
    flag: PermissionFlag.HTTP_REQUEST_TOOL,
    async execute(a, { ctx }) {
      if (!d.webSearch) return { results: [], note: 'No web search provider is configured' };
      return { results: await d.webSearch.search(a.query, a.limit, ctx) };
    },
  });

  // Pausing tools: the run stops and waits for a person. The answer comes back as the tool result.
  reg.register({
    name: 'ask_question',
    description: 'Ask the user a question and wait for the answer.',
    schema: z.object({ question: z.string().min(1), options: z.array(z.string()).optional() }),
    kind: 'pause',
    flag: AI,
    describe: (a) => a.question,
    async execute(_a, env) {
      return { answer: env.answer ?? null };
    },
  });
  reg.register({
    name: 'request_form',
    description: 'Ask the user to fill in a form (a list of fields) and wait for the values.',
    schema: z.object({ title: z.string(), fields: z.array(z.object({ name: z.string(), label: z.string(), type: z.enum(['text', 'number', 'date', 'boolean', 'select']).default('text'), options: z.array(z.string()).optional() })).min(1) }),
    kind: 'pause',
    flag: AI,
    describe: (a) => a.title,
    async execute(_a, env) {
      return { values: env.answer ?? null };
    },
  });
  reg.register({
    name: 'propose_action',
    description: 'Propose an action to the user and wait for them to accept or decline.',
    schema: z.object({ title: z.string(), details: z.string().optional() }),
    kind: 'pause',
    flag: AI,
    describe: (a) => a.title,
    async execute(_a, env) {
      return { accepted: env.answer !== false };
    },
  });

  // Lazy catalogue helpers (always offered when the catalogue is large).
  reg.register({
    name: 'search_tools',
    description: 'Find more tools by keyword. Matching tools become available to you on the next step.',
    schema: z.object({ query: z.string() }),
    kind: 'meta',
    flag: AI,
    async execute(a, { ctx }) {
      return reg.catalogue(ctx, a.query);
    },
  });
}
