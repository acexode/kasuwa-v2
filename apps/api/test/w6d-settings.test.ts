import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from './helpers/app';
import { DbService } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { ToolRegistry } from '../src/modules/ai/tools/registry';
import { AiGateway } from '../src/modules/ai/gateway/gateway.service';
import { buildIndexSql, indexExpression } from '../src/modules/metadata-advanced/indexes.service';
import type { ObjectDef, FieldDef } from '../src/modules/metadata-advanced/object-def';

let app: NestExpressApplication;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let dbs: DbService;

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  a = await signup(app, 'W6D A');
  b = await signup(app, 'W6D B');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
});
afterAll(async () => {
  await app.close();
});

/** Tenant tables are FORCE-RLS even for the owner, so read them under a tenant context. */
const q = async (t: TestTenant, query: string, params: unknown[] = []) => {
  const c = await dbs.appPool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)", [t.tenantId]);
    const r = await c.query(query, params);
    await c.query('commit');
    return r;
  } finally {
    c.release();
  }
};

const physicalIndex = async (name: string) => (await dbs.ownerPool.query('select indexdef from pg_indexes where indexname = $1', [name])).rows[0]?.indexdef as string | undefined;

describe('index DDL builder', () => {
  const field = (over: Partial<FieldDef>): FieldDef => ({ id: 'f', apiName: 'code', label: 'Code', type: 'TEXT', isSystem: false, isCustom: true, isActive: true, isNullable: true, isUnique: false, settings: {}, options: null, relation: null, position: 0, ...over });
  const obj = (over: Partial<ObjectDef>): ObjectDef => ({ id: '11111111-1111-4111-8111-111111111111', apiName: 'x', tableName: 'custom_record', storage: 'generic', labelIdentifierField: null, duplicateCriteria: [], programmeScoped: false, fields: [], field: () => undefined, ...over });
  const tenantId = '22222222-2222-4222-8222-222222222222';

  it('scopes the index to the tenant and object, and rejects unsafe names', () => {
    const ddl = buildIndexSql({ name: 'kx_0123456789abcdef0123', unique: true, tenantId, object: obj({}), fields: [field({})] });
    expect(ddl).toContain('CREATE UNIQUE INDEX CONCURRENTLY');
    expect(ddl).toContain("((data->>'code'))");
    expect(ddl).toContain(`tenant_id = '${tenantId}' AND object_id = '11111111-1111-4111-8111-111111111111' AND deleted_at IS NULL`);
    expect(() => indexExpression(obj({}), field({ apiName: "a'); drop table x;--" }))).toThrow();
    expect(() => buildIndexSql({ name: 'bad name', unique: false, tenantId, object: obj({}), fields: [field({})] })).toThrow();
    expect(() => buildIndexSql({ name: 'kx_0123456789abcdef0123', unique: false, tenantId: "x' or '1", object: obj({}), fields: [field({})] })).toThrow();
  });

  it('uses real columns for system fields and the custom container for table objects', () => {
    expect(indexExpression(obj({ storage: 'table', tableName: 'company' }), field({ apiName: 'domainName', isCustom: false, isSystem: true }))).toBe('"domain_name"');
    expect(indexExpression(obj({ storage: 'table', tableName: 'company' }), field({}))).toBe("((custom->>'code'))");
  });
});

describe('custom indexes', () => {
  let objectId: string;
  let codeId: string;
  let nameId: string;
  let addressId: string;
  let indexId: string;

  beforeAll(async () => {
    const o = await A.post('/metadata/objects', { apiName: 'asset', labelSingular: 'Asset', labelPlural: 'Assets' });
    objectId = o.body.data.id;
    codeId = (await A.post(`/metadata/objects/${objectId}/fields`, { apiName: 'code', label: 'Code', type: 'TEXT' })).body.data.id;
    nameId = (await A.post(`/metadata/objects/${objectId}/fields`, { apiName: 'serial', label: 'Serial', type: 'TEXT' })).body.data.id;
    addressId = (await A.post(`/metadata/objects/${objectId}/fields`, { apiName: 'site', label: 'Site', type: 'ADDRESS' })).body.data.id;
  });

  it('builds a concurrent partial index and lists it', async () => {
    const r = await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [codeId] });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ managed: true, status: 'ready', fields: ['code'], unique: false });
    indexId = r.body.data.id;
    const def = await physicalIndex(r.body.data.name);
    expect(def).toContain(a.tenantId);
    const list = await A.get(`/metadata/objects/${objectId}/indexes`);
    expect(list.body.data.filter((i: { managed: boolean }) => i.managed)).toHaveLength(1);
    expect(list.body.data.some((i: { managed: boolean; status: string }) => !i.managed && i.status === 'system')).toBe(true);
  });

  it('rejects duplicates, unsupported field types, unknown fields and repeated fields', async () => {
    expect((await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [codeId] })).status).toBe(409);
    expect((await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [addressId] })).status).toBe(422);
    expect((await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
    expect((await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [codeId, codeId] })).status).toBe(422);
    expect((await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [] })).status).toBe(400);
  });

  it('fails a unique build over duplicate data, leaving no index or invalid leftovers', async () => {
    await A.post('/records/asset', { name: 'one', serial: 'DUP' });
    await A.post('/records/asset', { name: 'two', serial: 'DUP' });
    const r = await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [nameId], unique: true });
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/duplicate/i);
    const left = await dbs.ownerPool.query("select 1 from pg_indexes where indexdef like '%serial%' and indexname like 'kx_%' and indexdef like $1", [`%${a.tenantId}%`]);
    expect(left.rowCount).toBe(0);
    const list = (await A.get(`/metadata/objects/${objectId}/indexes`)).body.data as { status: string }[];
    expect(list.some((i) => i.status === 'failed')).toBe(true);
  });

  it('enforces uniqueness once a unique index builds', async () => {
    await q(a, "delete from custom_record where data->>'serial' = 'DUP' and id = (select id from custom_record where data->>'serial' = 'DUP' limit 1)");
    const r = await A.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [nameId], unique: true });
    expect(r.status).toBe(201);
    expect((await A.post('/records/asset', { name: 'three', serial: 'DUP' })).status).toBeGreaterThanOrEqual(400);
  });

  it('is admin-only and invisible to other workspaces', async () => {
    const m = await addMember(app, a);
    const asMember = api(app, m.token, a.slug);
    expect((await asMember.get(`/metadata/objects/${objectId}/indexes`)).status).toBe(403);
    expect((await asMember.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [nameId] })).status).toBe(403);
    expect((await B.get(`/metadata/objects/${objectId}/indexes`)).status).toBe(404);
    expect((await B.post(`/metadata/objects/${objectId}/indexes`, { fieldIds: [codeId] })).status).toBe(404);
    expect((await B.delete(`/metadata/indexes/${indexId}`)).status).toBe(404);
    expect(await q(a, 'select 1 from object_index where id = $1', [indexId]).then((r) => r.rowCount)).toBe(1);
  });

  it('never shows another workspace\'s partial indexes in a system listing', async () => {
    const company = (await B.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'company');
    const fields = (await B.get(`/metadata/objects/${company.id}`)).body.data.fields as { id: string; apiName: string }[];
    const nameField = fields.find((f) => f.apiName === 'name')!;
    expect((await B.post(`/metadata/objects/${company.id}/indexes`, { fieldIds: [nameField.id] })).status).toBe(201);
    const aCompany = (await A.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'company');
    const seen = JSON.stringify((await A.get(`/metadata/objects/${aCompany.id}/indexes`)).body.data);
    expect(seen).not.toContain(b.tenantId);
    expect(seen).not.toContain('kx_');
  });

  it('deletes the physical index and the registry row', async () => {
    const name = (await q(a, 'select index_name from object_index where id = $1', [indexId])).rows[0].index_name as string;
    expect((await A.delete(`/metadata/indexes/${indexId}`)).status).toBe(204);
    expect(await physicalIndex(name)).toBeUndefined();
    expect((await A.delete(`/metadata/indexes/${indexId}`)).status).toBe(404);
  });
});

describe('AI prompts', () => {
  it('lists defaults, publishes versions, rejects unknown variables, and restores', async () => {
    const list = await A.get('/ai/prompts');
    expect(list.status).toBe(200);
    const chat = list.body.data.find((p: { name: string; locale: string }) => p.name === 'chat.system' && p.locale === 'en');
    expect(chat).toMatchObject({ version: 1, isDefault: true });
    expect(list.body.data.some((p: { name: string }) => p.name === 'agent.system')).toBe(true);

    const bad = await A.put('/ai/prompts/chat.system', { locale: 'en', body: 'Hi {{secret}}' });
    expect(bad.status).toBe(422);
    expect((await A.put('/ai/prompts/chat.system', { locale: 'en', body: '   ' })).status).toBe(422);
    expect((await A.put('/ai/prompts/thread.title', { locale: 'en', body: 'x' })).status).toBe(404);

    const v2 = await A.put('/ai/prompts/chat.system', { locale: 'en', body: 'Custom for {{userName}} in {{language}}' });
    expect(v2.body.data.version).toBe(2);
    const v3 = await A.put('/ai/prompts/chat.system', { locale: 'en', body: 'Second custom' });
    expect(v3.body.data.version).toBe(3);

    const versions = await A.get('/ai/prompts/chat.system/versions?locale=en');
    expect(versions.body.data.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
    expect(versions.body.data.find((v: { version: number }) => v.version === 1).builtin).toBe(true);

    const restored = await A.post('/ai/prompts/chat.system/restore', { locale: 'en', version: 1 });
    expect(restored.body.data.version).toBe(4);
    const rendered = await app.get(AiGateway).renderTemplate({ ...systemContext(a.tenantId) }, 'chat.system', { userName: 'Ada' });
    expect(rendered.text).toContain('You are Kasuwa AI');
    expect(rendered.template.version).toBe(4);
  });

  it('applies a published agent prompt only to its own workspace', async () => {
    await A.put('/ai/prompts/agent.system', { locale: 'en', body: 'AGENT {{agentName}} house rules' });
    const gw = app.get(AiGateway);
    expect((await gw.renderTemplate(systemContext(a.tenantId), 'agent.system', { agentName: 'Tidy' })).text).toBe('AGENT Tidy house rules');
    expect((await gw.renderTemplate(systemContext(b.tenantId), 'agent.system', { agentName: 'Tidy' })).text).toContain('automated agent');
    expect((await B.get('/ai/prompts/chat.system/versions?locale=en')).body.data).toHaveLength(1);
  });

  it('needs the AI settings permission', async () => {
    const m = await addMember(app, a);
    const asMember = api(app, m.token, a.slug);
    expect((await asMember.get('/ai/prompts')).status).toBe(403);
    expect((await asMember.put('/ai/prompts/chat.system', { locale: 'en', body: 'x' })).status).toBe(403);
  });
});

describe('AI tools', () => {
  it('lists tools, switches one off per workspace, and blocks it at run time', async () => {
    const list = await A.get('/ai/tools');
    expect(list.status).toBe(200);
    const tools = list.body.data as { name: string; enabled: boolean; locked: boolean }[];
    expect(tools.length).toBeGreaterThan(5);
    expect(tools.every((t) => t.enabled)).toBe(true);
    const target = tools.find((t) => !t.locked && t.name === 'search_records') ?? tools.find((t) => !t.locked)!;

    const off = await A.put(`/ai/tools/${target.name}`, { enabled: false });
    expect(off.body.data).toMatchObject({ name: target.name, enabled: false });
    expect((await A.get('/ai/tools')).body.data.find((t: { name: string }) => t.name === target.name).enabled).toBe(false);
    expect((await B.get('/ai/tools')).body.data.find((t: { name: string }) => t.name === target.name).enabled).toBe(true);

    const reg = app.get(ToolRegistry);
    const ctx = { ...systemContext(a.tenantId), permissionFlags: new Set(['AI']) };
    const run = await reg.run(target.name, {}, { ctx });
    expect(run).toEqual({ status: 'error', error: `Tool ${target.name} is disabled for this workspace` });
    expect(reg.visible(ctx).some((t) => t.name === target.name)).toBe(false);
    expect(reg.visible({ ...ctx, tenantId: b.tenantId }).some((t) => t.name === target.name)).toBe(true);

    await A.put(`/ai/tools/${target.name}`, { enabled: true });
    expect(reg.visible(ctx).some((t) => t.name === target.name)).toBe(true);
  });

  it('refuses to switch off core tools or unknown tools', async () => {
    expect((await A.put('/ai/tools/ask_question', { enabled: false })).status).toBe(422);
    expect((await A.put('/ai/tools/not_a_tool', { enabled: false })).status).toBe(404);
    expect((await A.put('/ai/tools/get_record', { enabled: 'no' })).status).toBe(400);
  });

  it('needs the AI settings permission', async () => {
    const m = await addMember(app, a);
    const asMember = api(app, m.token, a.slug);
    expect((await asMember.get('/ai/tools')).status).toBe(403);
    expect((await asMember.put('/ai/tools/get_record', { enabled: false })).status).toBe(403);
  });
});

describe('app and worker monitoring', () => {
  it('is instance-admin only', async () => {
    expect((await A.get('/admin/apps/health')).status).toBe(403);
    expect((await A.get('/admin/workers')).status).toBe(403);
  });

  it('reports installs, errors and recent failures per application', async () => {
    await dbs.withGlobalTx((tx) => tx.execute(sql`update "user" set is_instance_admin = true where id = ${a.userId}`));
    const ctx = systemContext(a.tenantId);
    const slug = `mon-${a.slug}`;
    await dbs.withTenantTx(ctx, async (tx) => {
      const reg = (await tx.execute(sql`insert into app_registration (universal_id, slug, name, source_type, owner_tenant_id) values (gen_random_uuid(), ${slug}, 'Mon', 'local', ${a.tenantId}) returning id, universal_id`)).rows[0] as { id: string; universal_id: string };
      const inst = (await tx.execute(sql`insert into app_installation (tenant_id, registration_id, app_universal_id, slug, version, status) values (${a.tenantId}, ${reg.id}, ${reg.universal_id}, ${slug}, '1.0.0', 'installed') returning id`)).rows[0] as { id: string };
      await tx.execute(sql`insert into app_function_log (tenant_id, installation_id, function_name, invocation_id, trigger, status, error) values (${a.tenantId}, ${inst.id}, 'sync', gen_random_uuid(), 'event', 'error', 'boom')`);
      await tx.execute(sql`insert into app_function_log (tenant_id, installation_id, function_name, invocation_id, trigger, status) values (${a.tenantId}, ${inst.id}, 'sync', gen_random_uuid(), 'event', 'ok')`);
      await tx.execute(sql`insert into app_job (tenant_id, installation_id, kind, status, error, finished_at) values (${a.tenantId}, ${inst.id}, 'upgrade', 'failed', 'bad manifest', now())`);
    });
    const r = await A.get('/admin/apps/health');
    expect(r.status).toBe(200);
    const mine = r.body.data.apps.find((x: { slug: string }) => x.slug === slug);
    expect(mine).toMatchObject({ installs: 1, functionRuns24h: 2, functionErrors24h: 1, failedJobs7d: 1, status: 'attention' });
    expect(mine.lastRunAt).toBeTruthy();
    expect(r.body.data.recentFailures.some((f: { message: string }) => f.message === 'boom')).toBe(true);
    expect(r.body.data.recentFailures.some((f: { message: string }) => f.message === 'bad manifest')).toBe(true);
    const w = await A.get('/admin/workers');
    expect(w.status).toBe(200);
    expect(Array.isArray(w.body.data)).toBe(true);
  });
});

describe('channel overview', () => {
  it('lists every channel with a normalised status and no secrets, isolated per workspace', async () => {
    const empty = await B.get('/channels/overview');
    expect(empty.status).toBe(200);
    expect(empty.body.data.map((c: { channel: string }) => c.channel)).toEqual(['EMAIL', 'WHATSAPP', 'SMS', 'WEBCHAT', 'USSD']);
    expect(empty.body.data.every((c: { status: string }) => c.status === 'not_configured')).toBe(true);

    await dbs.withTenantTx(systemContext(a.tenantId), async (tx) => {
      await tx.execute(sql`insert into channel_account (tenant_id, kind, provider, name, webhook_token, credentials_enc, status) values (${a.tenantId}, 'WHATSAPP', 'meta', 'Support line', ${'tok-secret-1-' + a.slug}, 'enc-secret', 'ACTIVE')`);
      await tx.execute(sql`insert into channel_account (tenant_id, kind, provider, name, webhook_token, status) values (${a.tenantId}, 'SMS', 'termii', 'Alerts', ${'tok-secret-2-' + a.slug}, 'DISABLED')`);
      await tx.execute(sql`insert into sending_domain (tenant_id, domain, status, dkim_selector) values (${a.tenantId}, 'mail.example.com', 'pending', 's1')`);
      await tx.execute(sql`insert into ussd_menu (tenant_id, name, service_code, webhook_token, status) values (${a.tenantId}, 'Balance', '*123#', ${'tok-secret-3-' + a.slug}, 'LIVE')`);
    });
    const r = await A.get('/channels/overview');
    const by = Object.fromEntries(r.body.data.map((c: { channel: string }) => [c.channel, c]));
    expect(by.WHATSAPP).toMatchObject({ status: 'active', href: 'settings/channels' });
    expect(by.SMS.status).toBe('disabled');
    expect(by.EMAIL).toMatchObject({ status: 'pending', href: 'settings/communication' });
    expect(by.USSD).toMatchObject({ status: 'active', href: 'chatbots' });
    expect(by.WEBCHAT.status).toBe('not_configured');
    expect(JSON.stringify(r.body)).not.toMatch(/tok-secret|enc-secret/);
    expect(JSON.stringify((await B.get('/channels/overview')).body)).not.toContain('Support line');
  });
});
