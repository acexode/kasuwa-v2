import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorkerRegistry } from '../../src/core/events/worker-registry';
import { WorkersService } from '../../src/core/events/workers.service';
import { FEATURE_MODULES } from '../../src/modules';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

/**
 * Boots the FULL app (core plus every FEATURE_MODULES entry) with WORKER_INLINE=true, the way `main.ts` does, then hits one
 * GET per module. It catches DI and module-ordering failures that per-module tests (which load few modules) cannot.
 *
 * Every feature module must have a probe route here; the coverage test fails otherwise, so new modules cannot skip it.
 */
const PROBES: Record<string, string> = {
  UsageModule: '/usage/balance',
  AuditModule: '/audit/settings',
  SecurityModule: '/security/settings',
  DataModelModule: '/metadata/translations',
  ViewsModule: '/views?object=company',
  DashboardsModule: '/dashboards',
  WorkspaceAdminModule: '/workspace/lab',
  ImportExportModule: '/import-templates?objectId={companyId}',
  S4Module: '/layouts',
  EmailModule: '/email-templates',
  WorkflowsModule: '/workflows',
  AiModule: '/ai/models',
  McpModule: '/mcp/api-keys',
  AppsModule: '/apps/installed',
  TerritoriesModule: '/territories/summary/00000000-0000-4000-8000-000000000001',
  ForecastingModule: '/fiscal/calendar',
  GamificationModule: '/gamification/leaderboard',
  InsightsModule: '/scoring/config/opportunity',
  ContactCentreModule: '/telephony/connections',
  SalesModule: '/sales/pipelines',
  LeadsModule: '/leads/capture-config',
  DocumentsModule: '/documents/library/folders',
  ComplianceModule: '/consent/settings',
  PortalModule: '/portals',
  PartnersModule: '/partners/deals',
  CommunityModule: '/community/moderation-queue',
  ChatOpsModule: '/chatops/installs',
  ServiceDeskModule: '/business-hours/calendars',
  MarketingModule: '/segments/status',
  OmnichannelModule: '/channels/accounts',
  CommerceModule: '/commerce/settings',
  Contact360Module: '/contacts/{personId}/profile',
  SubscriptionModule: '/billing/plans',
};

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
const savedInline = process.env.WORKER_INLINE;

beforeAll(async () => {
  process.env.WORKER_INLINE = 'true';
  app = await startApp();
  await app.get(WorkersService).start({ pollMs: 200 });
  t = await signup(app);
  A = api(app, t.token, t.slug);
});

afterAll(async () => {
  await app.get(WorkersService).stop();
  await app.close();
  if (savedInline === undefined) delete process.env.WORKER_INLINE;
  else process.env.WORKER_INLINE = savedInline;
});

describe('full app boot', () => {
  it('has a probe for every feature module', () => {
    const missing = FEATURE_MODULES.map((m) => m.name).filter((n) => !(n in PROBES));
    expect(missing).toEqual([]);
  });

  it('serves health and the OpenAPI document', async () => {
    expect((await A.get('/health')).status).toBeLessThan(500);
    const doc = await A.raw('get', '/openapi.json');
    expect(doc.status).toBe(200);
    expect(Object.keys(doc.body.paths).length).toBeGreaterThan(100);
  });

  it.each(Object.entries(PROBES))('%s answers %s', async (_name, path) => {
    const objects = await A.get('/metadata/objects');
    const companyId = (objects.body.data as { id: string; apiName: string }[]).find((o) => o.apiName === 'company')!.id;
    // The contact page routes are keyed on a record, so that probe makes a contact first.
    const personId = path.includes('{personId}') ? ((await A.post('/records/person', { name: { firstName: 'Probe', lastName: 'Contact' } })).body.data.id as string) : '';
    const res = await A.get(path.replace('{companyId}', companyId).replace('{personId}', personId));
    expect(res.status, `${path}: ${JSON.stringify(res.body).slice(0, 300)}`).toBe(200);
  });

  it('records API and auth still work with every module loaded', async () => {
    const created = await A.post('/records/company', { name: 'Smoke Ltd' });
    expect(created.status).toBe(201);
    expect((await A.get('/auth/me')).status).toBe(200);
  });

  it('worker registry started alongside the inline workers', () => {
    const reg = app.get(WorkerRegistry);
    expect(reg.isRunning).toBe(true);
  });
});
