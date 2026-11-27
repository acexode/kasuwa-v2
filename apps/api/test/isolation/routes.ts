/**
 * Table of routes covered by the isolation suite. EVERY STREAM adds rows for its own routes here.
 *
 * Fixture: 2 tenants (T1, T2) x 2 programmes (P1, P2). Victim data lives in T1/P1. For each row the suite
 * replays the request as three attackers and asserts no access and no leak:
 *   - `foreignTenantOwnHeader`: T2 admin using T2's own tenant header (ids from T1 must not resolve)
 *   - `foreignTenantVictimHeader`: T2 admin sending T1's tenant header (must be 403)
 *   - `otherProgramme`: a T1 Member who belongs only to P2 (T1/P1 data must be invisible)
 * Rows with `list: true` return collections: the suite checks the response mentions none of the victim ids.
 * Other rows address one victim resource: the suite expects 403/404 and checks the victim is unchanged.
 */
import type { IsolationFixture } from './fixture';

export type IsolationCase = {
  name: string;
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  path: (fx: IsolationFixture) => string;
  body?: (fx: IsolationFixture) => object;
  /** Collection endpoint: expect 200/4xx but never any victim id in the body. */
  list?: boolean;
  /**
   * Skip an attacker for routes where it does not apply (e.g. tenant-wide metadata is legitimately
   * visible to every member of the tenant, so `otherProgramme` is skipped).
   */
  skip?: ('foreignTenantOwnHeader' | 'foreignTenantVictimHeader' | 'otherProgramme')[];
};

const rec = (object: string, key: keyof IsolationFixture['victim']) => (fx: IsolationFixture) => `/records/${object}/${fx.victim[key]}`;

export const ISOLATION_CASES: IsolationCase[] = [
  // ---- S6: email, calendar, campaigns (list routes must never leak victim ids; id routes must not resolve)
  ...['/connected-accounts', '/message-channels', '/email-drafts', '/email-templates', '/email-snippets', '/email-blocklist', '/sending-domains', '/campaigns', '/campaigns/lists', '/campaigns/topics',
    '/campaigns/suppressions', '/booking-pages', '/calendar/events', '/calendar/channels'].map((p): IsolationCase => ({ name: `S6 list ${p}`, method: 'get', path: () => p, list: true })),
  { name: 'S6 messages of a person', method: 'get', path: ((fx: IsolationFixture) => `/records/person/${fx.victim.personId}/messages`), list: true },
  { name: 'S6 events of a person', method: 'get', path: (fx) => `/records/person/${fx.victim.personId}/events`, list: true },
  { name: 'S6 delete unknown account', method: 'delete', path: () => '/connected-accounts/00000000-0000-4000-8000-000000000001' },
  // ---- W4-8: portals, partners, community, chat integrations (staff routes; portal-token isolation lives in w48-*.test.ts)
  { name: 'W4-8 list portals', method: 'get', path: () => '/portals', list: true },
  { name: 'W4-8 GET victim portal', method: 'get', path: (fx) => `/portals/${fx.victim.portalId}` },
  { name: 'W4-8 PATCH victim portal', method: 'patch', path: (fx) => `/portals/${fx.victim.portalId}`, body: () => ({ name: 'hijacked' }) },
  { name: 'W4-8 DELETE victim portal', method: 'delete', path: (fx) => `/portals/${fx.victim.portalId}` },
  { name: 'W4-8 set domain on victim portal', method: 'put', path: (fx) => `/portals/${fx.victim.portalId}/domain`, body: () => ({ host: 'evil.example.com' }) },
  { name: 'W4-8 list victim portal users', method: 'get', path: (fx) => `/portals/${fx.victim.portalId}/users`, list: true },
  { name: 'W4-8 invite into victim portal', method: 'post', path: (fx) => `/portals/${fx.victim.portalId}/users`, body: () => ({ email: 'evil@example.com', partnerId: '00000000-0000-4000-8000-000000000001' }) },
  { name: 'W4-8 roles of victim portal', method: 'get', path: (fx) => `/portals/${fx.victim.portalId}/roles`, list: true },
  { name: 'W4-8 list partner deals', method: 'get', path: () => '/partners/deals', list: true },
  { name: 'W4-8 GET victim deal', method: 'get', path: (fx) => `/partners/deals/${fx.victim.dealId}` },
  { name: 'W4-8 decide victim deal', method: 'post', path: (fx) => `/partners/deals/${fx.victim.dealId}/decision`, body: () => ({ decision: 'reject', reason: 'nope' }) },
  { name: 'W4-8 convert victim deal', method: 'post', path: (fx) => `/partners/deals/${fx.victim.dealId}/convert` },
  { name: 'W4-8 list MDF', method: 'get', path: () => '/partners/mdf', list: true },
  { name: 'W4-8 lead rules', method: 'get', path: () => '/partners/lead-rules', list: true },
  { name: 'W4-8 lead assignments', method: 'get', path: () => '/partners/leads', list: true },
  { name: 'W4-8 GET victim partner record', method: 'get', path: rec('partner', 'partnerId') },
  { name: 'W4-8 PATCH victim partner record', method: 'patch', path: rec('partner', 'partnerId'), body: () => ({ name: 'hijacked' }) },
  { name: 'W4-8 GET victim deal record', method: 'get', path: rec('dealRegistration', 'dealId') },
  { name: 'W4-8 moderation queue', method: 'get', path: () => '/community/moderation-queue', list: true },
  { name: 'W4-8 hide victim topic', method: 'post', path: (fx) => `/community/topics/${fx.victim.topicId}/hide` },
  { name: 'W4-8 escalate victim topic', method: 'post', path: (fx) => `/community/topics/${fx.victim.topicId}/escalate` },
  { name: 'W4-8 GET victim topic record', method: 'get', path: rec('communityTopic', 'topicId') },
  { name: 'W4-8 list chat installs', method: 'get', path: () => '/chatops/installs', list: true },
  { name: 'W4-8 revoke victim chat install', method: 'delete', path: (fx) => `/chatops/installs/${fx.victim.installId}` },
  { name: 'W4-8 routes of victim chat install', method: 'get', path: (fx) => `/chatops/installs/${fx.victim.installId}/routes`, list: true },
  { name: 'W4-8 test victim chat install', method: 'post', path: (fx) => `/chatops/installs/${fx.victim.installId}/test` },
  { name: 'W4-8 chat delivery log', method: 'get', path: () => '/chatops/messages', list: true },
  // ---- records: standard objects
  { name: 'GET company by id', method: 'get', path: rec('company', 'companyId') },
  { name: 'PATCH company', method: 'patch', path: rec('company', 'companyId'), body: () => ({ name: 'hijacked' }) },
  { name: 'DELETE company (soft)', method: 'delete', path: rec('company', 'companyId') },
  { name: 'DELETE company (hard)', method: 'delete', path: (fx) => `/records/company/${fx.victim.companyId}?hard=true` },
  { name: 'restore company', method: 'post', path: (fx) => `/records/company/${fx.victim.companyId}/restore` },
  { name: 'GET person by id', method: 'get', path: rec('person', 'personId') },
  { name: 'PATCH person', method: 'patch', path: rec('person', 'personId'), body: () => ({ city: 'Hijack' }) },
  { name: 'GET opportunity by id', method: 'get', path: rec('opportunity', 'opportunityId') },
  { name: 'GET note by id', method: 'get', path: rec('note', 'noteId') },
  { name: 'GET custom record by id', method: 'get', path: rec('isoThing', 'customId') },
  { name: 'PATCH custom record', method: 'patch', path: rec('isoThing', 'customId'), body: () => ({ name: 'hijacked' }) },
  { name: 'DELETE custom record (hard)', method: 'delete', path: (fx) => `/records/isoThing/${fx.victim.customId}?hard=true` },
  { name: 'list companies', method: 'get', path: () => '/records/company?withDeleted=true', list: true },
  { name: 'query people by victim name', method: 'post', path: () => '/records/person/query', body: () => ({ filter: { 'name.firstName': { eq: 'Victim' } } }), list: true },
  { name: 'query custom records', method: 'post', path: () => '/records/isoThing/query', body: () => ({}), list: true },
  { name: 'aggregate opportunities', method: 'post', path: () => '/records/opportunity/aggregate', body: () => ({ groupBy: [{ field: 'name' }] }), list: true },
  { name: 'timeline of victim company', method: 'post', path: () => '/records/timelineActivity/query', body: (fx) => ({ filter: { targetId: { eq: fx.victim.companyId } } }), list: true },
  { name: 'list note targets', method: 'get', path: () => '/records/noteTarget', list: true },
  // ---- metadata (tenant-wide: every member of the tenant may read it, so only tenant attackers apply)
  { name: 'GET object metadata', method: 'get', path: (fx) => `/metadata/objects/${fx.victim.objectId}`, skip: ['otherProgramme'] },
  { name: 'PATCH object metadata', method: 'patch', path: (fx) => `/metadata/objects/${fx.victim.objectId}`, body: () => ({ labelSingular: 'Hijack' }), skip: ['otherProgramme'] },
  { name: 'DELETE object metadata', method: 'delete', path: (fx) => `/metadata/objects/${fx.victim.objectId}`, skip: ['otherProgramme'] },
  { name: 'create field on victim object', method: 'post', path: (fx) => `/metadata/objects/${fx.victim.objectId}/fields`, body: () => ({ apiName: 'evil', label: 'Evil', type: 'TEXT' }), skip: ['otherProgramme'] },
  { name: 'PATCH field metadata', method: 'patch', path: (fx) => `/metadata/fields/${fx.victim.fieldId}`, body: () => ({ label: 'Hijack' }), skip: ['otherProgramme'] },
  { name: 'DELETE field metadata', method: 'delete', path: (fx) => `/metadata/fields/${fx.victim.fieldId}`, skip: ['otherProgramme'] },
  // ---- S5: workflows, approvals, blueprint, webhooks, logic functions (permission-gated; nothing here may leak across tenants)
  { name: 'list workflows', method: 'get', path: () => '/workflows', list: true },
  { name: 'list webhooks', method: 'get', path: () => '/webhooks', list: true },
  { name: 'list logic functions', method: 'get', path: () => '/logic-functions', list: true },
  { name: 'list approval processes', method: 'get', path: () => '/approval-processes', list: true },
  { name: 'my approvals inbox', method: 'get', path: () => '/approvals/inbox', list: true },
  { name: 'transitions of victim opportunity', method: 'get', path: (fx) => `/records/opportunity/${fx.victim.opportunityId}/transitions?field=stage`, list: true },
  // ---- apps (S8): per-tenant installations, hooks and registrations
  { name: 'list installed apps', method: 'get', path: () => '/apps/installed', list: true },
  { name: 'list app hooks', method: 'get', path: () => '/apps/hooks', list: true },
  { name: 'list app registrations', method: 'get', path: () => '/apps/registrations', list: true },
  // ---- S4: activities, timeline, layouts, navigation, notifications (all member- or tenant-scoped lists)
  { name: 'S4 notes of victim company', method: 'get', path: (fx) => `/notes?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'S4 tasks of victim company', method: 'get', path: (fx) => `/tasks?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'S4 comments of victim company', method: 'get', path: (fx) => `/comments?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'S4 files of victim company', method: 'get', path: (fx) => `/files?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'S4 timeline of victim company', method: 'get', path: (fx) => `/timeline?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'S4 GET victim note', method: 'get', path: (fx) => `/notes/${fx.victim.noteId}` },
  { name: 'S4 DELETE victim note', method: 'delete', path: (fx) => `/notes/${fx.victim.noteId}` },
  { name: 'S4 list layouts', method: 'get', path: () => '/layouts', list: true, skip: ['otherProgramme'] },
  { name: 'S4 navigation', method: 'get', path: () => '/navigation', list: true, skip: ['otherProgramme'] },
  { name: 'S4 notifications', method: 'get', path: () => '/notifications', list: true, skip: ['otherProgramme'] },
  // ---- S3: search, dedup, validation, formulas, graphql
  { name: 'search for victim', method: 'get', path: () => '/search?q=Victim', list: true },
  { name: 'duplicates of victim company', method: 'post', path: () => `/records/company/duplicates`, body: (fx) => ({ id: fx.victim.companyId }), list: true },
  { name: 'merge victim company', method: 'post', path: () => '/records/company/merge', body: (fx) => ({ survivorId: fx.victim.companyId, mergeIds: ['00000000-0000-4000-8000-000000000001'] }) },
  { name: 'list validation rules of victim object', method: 'get', path: (fx) => `/metadata/objects/${fx.victim.objectId}/validation-rules`, skip: ['otherProgramme'] },
  { name: 'create validation rule on victim object', method: 'post', path: (fx) => `/metadata/objects/${fx.victim.objectId}/validation-rules`, body: () => ({ name: 'x', expression: 'true', errorMessage: 'm' }), skip: ['otherProgramme'] },
  { name: 'formula values of victim company', method: 'post', path: (fx) => `/metadata/objects/${fx.victim.objectId}/formula/values`, body: (fx) => ({ ids: [fx.victim.customId] }), skip: ['otherProgramme'] },
  { name: 'add option on victim field', method: 'post', path: (fx) => `/metadata/fields/${fx.victim.fieldId}/options`, body: () => ({ value: 'X', label: 'X' }), skip: ['otherProgramme'] },
  { name: 'graphql list companies', method: 'post', path: () => '/graphql', body: () => ({ query: '{ companies { edges { node { id name } } } }' }), list: true },
  { name: 'tenant openapi', method: 'get', path: () => '/openapi/tenant.json', list: true, skip: ['otherProgramme'] },
  // ---- S2: views, dashboards, reports, import/export (tenant-wide config; ids are random so lists must not leak)
  { name: 'list company views', method: 'get', path: () => '/views?object=company', list: true, skip: ['otherProgramme'] },
  { name: 'list dashboards', method: 'get', path: () => '/dashboards', list: true, skip: ['otherProgramme'] },
  { name: 'list reports', method: 'get', path: () => '/reports', list: true, skip: ['otherProgramme'] },
  { name: 'list report schedules', method: 'get', path: () => '/report-schedules', list: true, skip: ['otherProgramme'] },
  { name: 'chart data on victim company', method: 'post', path: () => '/charts/data', body: () => ({ object: 'company', aggregate: { op: 'count' }, groupBy: { field: 'name' } }), list: true },
  { name: 'bulk delete by filter on victim data', method: 'post', path: () => '/bulk/company/delete', body: () => ({ filter: { name: { contains: 'Victim' } } }), list: true },
  { name: 'single-record export of victim company', method: 'get', path: (fx) => `/records-export/company/${fx.victim.companyId}?format=csv` },
  // ---- tenancy
  { name: 'list programmes', method: 'get', path: () => '/programmes', list: true, skip: [] },
  // ---- S7: AI, usage, audit, MCP (collections are tenant-scoped; the attacker must never see another tenant's rows)
  { name: 'S7 list AI threads', method: 'get', path: () => '/ai/threads', list: true },
  { name: 'S7 list AI agents', method: 'get', path: () => '/ai/agents', list: true },
  { name: 'S7 list AI skills', method: 'get', path: () => '/ai/skills', list: true },
  { name: 'S7 audit events of victim company', method: 'get', path: (fx) => `/audit/events?recordId=${fx.victim.companyId}`, list: true },
  { name: 'S7 audit verify', method: 'get', path: () => '/audit/verify', list: true },
  { name: 'S7 usage balance', method: 'get', path: () => '/usage/balance', list: true },
  { name: 'S7 usage limits', method: 'get', path: () => '/usage/limits', list: true },
  { name: 'S7 MCP api keys', method: 'get', path: () => '/mcp/api-keys', list: true },
  { name: 'S7 MCP servers', method: 'get', path: () => '/mcp/servers', list: true },
  // ---- S1: sharing and access configuration
  { name: 'S1 share a victim record', method: 'post', path: () => '/access/shares', body: (fx) => ({ objectId: fx.victim.objectId, recordId: fx.victim.customId, granteeType: 'member', granteeId: fx.t2.memberId, access: 'full' }) },
  { name: 'S1 list row-level rules', method: 'get', path: () => '/access/rules', list: true },
  { name: 'S1 list members', method: 'get', path: () => '/members', list: true },
  { name: 'S1 list api keys', method: 'get', path: () => '/api-keys', list: true },
  { name: 'S1 security settings', method: 'get', path: () => '/security/settings', list: true },
];
