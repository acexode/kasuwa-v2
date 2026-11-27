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
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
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
  // ---- W4-6: contact centre (telephony, dispositions, scripting, QA, wallboards)
  ...['/telephony/connections', '/telephony/agents', '/telephony/recording-policies', '/dispositions/trees', '/scripts', '/qa/scorecards', '/qa/evaluations', '/qa/sampling-rules', '/qa/disputes', '/wallboards']
    .map((p): IsolationCase => ({ name: `W4-6 list ${p}`, method: 'get', path: () => p, list: true })),
  { name: 'W4-6 call history of victim person', method: 'get', path: (fx) => `/telephony/history/person/${fx.victim.personId}`, list: true },
  { name: 'W4-6 GET victim call', method: 'get', path: rec('call', 'callId') },
  { name: 'W4-6 PATCH victim call', method: 'patch', path: rec('call', 'callId'), body: () => ({ notes: 'hijacked' }) },
  { name: 'W4-6 screen-pop of victim call', method: 'get', path: (fx) => `/telephony/calls/${fx.victim.callId}/screen-pop` },
  { name: 'W4-6 transcript of victim call', method: 'get', path: (fx) => `/telephony/calls/${fx.victim.callId}/transcript` },
  { name: 'W4-6 hangup victim call', method: 'post', path: (fx) => `/telephony/calls/${fx.victim.callId}/hangup` },
  { name: 'W4-6 play victim recording', method: 'get', path: (fx) => `/telephony/calls/${fx.victim.callId}/recording` },
  { name: 'W4-6 legal hold on victim call', method: 'post', path: (fx) => `/telephony/calls/${fx.victim.callId}/legal-hold`, body: () => ({ hold: true }) },
  { name: 'W4-6 GET victim disposition tree', method: 'get', path: (fx) => `/dispositions/trees/${fx.victim.treeId}` },
  { name: 'W4-6 dispositions for victim call', method: 'get', path: (fx) => `/dispositions/calls/${fx.victim.callId}` },
  { name: 'W4-6 record disposition on victim call', method: 'post', path: (fx) => `/dispositions/calls/${fx.victim.callId}/record`, body: () => ({ code: 'x' }) },
  { name: 'W4-6 DELETE victim tree', method: 'delete', path: (fx) => `/dispositions/trees/${fx.victim.treeId}` },
  { name: 'W4-6 GET victim script', method: 'get', path: (fx) => `/scripts/${fx.victim.scriptId}` },
  { name: 'W4-6 script for victim call', method: 'get', path: (fx) => `/scripts/for-call/${fx.victim.callId}` },
  { name: 'W4-6 start script run on victim call', method: 'post', path: () => '/scripts/runs', body: (fx) => ({ callId: fx.victim.callId }) },
  { name: 'W4-6 DELETE victim script', method: 'delete', path: (fx) => `/scripts/${fx.victim.scriptId}` },
  { name: 'W4-6 GET victim evaluation', method: 'get', path: (fx) => `/qa/evaluations/${fx.victim.evaluationId}` },
  { name: 'W4-6 PATCH victim evaluation', method: 'patch', path: (fx) => `/qa/evaluations/${fx.victim.evaluationId}`, body: () => ({ feedback: 'hijacked' }) },
  { name: 'W4-6 submit victim evaluation', method: 'post', path: (fx) => `/qa/evaluations/${fx.victim.evaluationId}/submit` },
  { name: 'W4-6 dispute victim evaluation', method: 'post', path: (fx) => `/qa/evaluations/${fx.victim.evaluationId}/dispute`, body: () => ({ reason: 'not mine' }) },
  { name: 'W4-6 PATCH victim scorecard', method: 'patch', path: (fx) => `/qa/scorecards/${fx.victim.scorecardId}`, body: () => ({ name: 'hijacked' }) },
  { name: 'W4-6 GET victim wallboard', method: 'get', path: (fx) => `/wallboards/${fx.victim.wallboardId}` },
  { name: 'W4-6 snapshot of victim wallboard', method: 'get', path: (fx) => `/wallboards/${fx.victim.wallboardId}/snapshot` },
  { name: 'W4-6 DELETE victim wallboard', method: 'delete', path: (fx) => `/wallboards/${fx.victim.wallboardId}` },
  // ---- S6: email, calendar, campaigns (list routes must never leak victim ids; id routes must not resolve)
  ...['/connected-accounts', '/message-channels', '/email-drafts', '/email-templates', '/email-snippets', '/email-blocklist', '/sending-domains', '/campaigns', '/campaigns/lists', '/campaigns/topics',
    '/campaigns/suppressions', '/booking-pages', '/calendar/events', '/calendar/channels'].map((p): IsolationCase => ({ name: `S6 list ${p}`, method: 'get', path: () => p, list: true })),
  { name: 'S6 messages of a person', method: 'get', path: ((fx: IsolationFixture) => `/records/person/${fx.victim.personId}/messages`), list: true },
  { name: 'S6 events of a person', method: 'get', path: (fx) => `/records/person/${fx.victim.personId}/events`, list: true },
  { name: 'S6 delete unknown account', method: 'delete', path: () => '/connected-accounts/00000000-0000-4000-8000-000000000001' },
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
  // ---- W4-7: revenue intelligence (id routes must not resolve across tenants or programmes; lists must not leak victim ids)
  { name: 'W47 territories of a victim company', method: 'get', path: (fx) => `/records/company/${fx.victim.companyId}/territories` },
  { name: 'W47 assign a victim company to a territory', method: 'put', path: (fx) => `/records/company/${fx.victim.companyId}/territories/00000000-0000-4000-8000-000000000001` },
  { name: 'W47 score of a victim opportunity', method: 'get', path: (fx) => `/records/opportunity/${fx.victim.opportunityId}/score` },
  { name: 'W47 compute score of a victim opportunity', method: 'post', path: (fx) => `/records/opportunity/${fx.victim.opportunityId}/score` },
  { name: 'W47 suggestions for a victim opportunity', method: 'get', path: (fx) => `/records/opportunity/${fx.victim.opportunityId}/suggestions` },
  { name: 'W47 quality of a victim company', method: 'get', path: (fx) => `/data-quality/records/company/${fx.victim.companyId}` },
  { name: 'W47 top scored opportunities', method: 'get', path: () => '/scoring/opportunity/top', list: true },
  { name: 'W47 stale companies', method: 'get', path: () => '/data-quality/stale/company?days=1', list: true },
  { name: 'W47 quality of companies', method: 'get', path: () => '/data-quality/objects/company', list: true },
  { name: 'W47 fiscal periods', method: 'get', path: () => '/fiscal/periods', list: true },
  { name: 'W47 forecast settings', method: 'get', path: () => '/forecast/settings', list: true },
  { name: 'W47 forecast drilldown of a foreign member', method: 'get', path: (fx) => `/forecast/drilldown?periodId=00000000-0000-4000-8000-000000000001&memberId=${fx.t1.memberId}`, list: true },
  { name: 'W47 gamification leaderboard', method: 'get', path: () => '/gamification/leaderboard', list: true },
  { name: 'W47 gamification targets', method: 'get', path: () => '/gamification/targets', list: true },
  { name: 'W47 anomalies', method: 'get', path: () => '/anomalies', list: true },
  { name: 'W47 joined reports', method: 'get', path: () => '/joined-reports', list: true },
  { name: 'W47 run unknown joined report', method: 'post', path: () => '/joined-reports/00000000-0000-4000-8000-000000000001/run' },
  { name: 'W47 joined report preview over victim company', method: 'post', path: () => '/joined-reports/preview', list: true, body: () => ({ primary: { object: 'company' }, joins: [{ alias: 'p', object: 'person', left: 'id', right: 'companyId' }], type: 'TABULAR', columns: ['name', 'id'] }) },
  { name: 'W47 warehouse syncs', method: 'get', path: () => '/warehouse-syncs', list: true },
  { name: 'W47 mass transfer history', method: 'get', path: () => '/data-quality/transfers', list: true },
  { name: 'W47 mass transfer of victim records', method: 'post', path: () => '/data-quality/transfer', list: true, body: (fx) => ({ object: 'company', fromOwnerId: fx.t1.memberId, toOwnerId: fx.t2.memberId, dryRun: true }) },
  // ---- W4-1: sales core (id routes resolve through the records service, so foreign and other-programme ids must 404)
  { name: 'W4-1 list pipelines', method: 'get', path: () => '/sales/pipelines', list: true },
  { name: 'W4-1 account hierarchy', method: 'get', path: (fx) => `/sales/accounts/${fx.victim.companyId}/hierarchy` },
  { name: 'W4-1 account relationship map', method: 'get', path: (fx) => `/sales/accounts/${fx.victim.companyId}/relationship-map` },
  { name: 'W4-1 account summary', method: 'get', path: (fx) => `/sales/accounts/${fx.victim.companyId}/summary` },
  { name: 'W4-1 contact summary', method: 'get', path: (fx) => `/sales/contacts/${fx.victim.personId}/summary` },
  { name: 'W4-1 opportunity guidance', method: 'get', path: (fx) => `/sales/opportunities/${fx.victim.opportunityId}/guidance` },
  { name: 'W4-1 opportunity relationship map', method: 'get', path: (fx) => `/sales/opportunities/${fx.victim.opportunityId}/relationship-map` },
  { name: 'W4-1 opportunity splits', method: 'get', path: (fx) => `/sales/opportunities/${fx.victim.opportunityId}/splits` },
  { name: 'W4-1 replace splits', method: 'put', path: (fx) => `/sales/opportunities/${fx.victim.opportunityId}/splits`, body: (fx) => ({ splits: [{ memberId: fx.t2.memberId, percent: 100 }] }) },
  { name: 'W4-1 pipeline board of unknown id', method: 'get', path: () => '/sales/pipelines/00000000-0000-4000-8000-000000000001/board' },
  { name: 'W4-1 convert unknown lead', method: 'post', path: () => '/leads/00000000-0000-4000-8000-000000000001/convert', body: () => ({}) },
  { name: 'W4-1 convert preview of unknown lead', method: 'get', path: () => '/leads/00000000-0000-4000-8000-000000000001/convert-preview' },
  { name: 'W4-1 assign unknown lead', method: 'post', path: () => '/leads/00000000-0000-4000-8000-000000000001/assign' },
  // ---- W4-10: documents, e-signature, buttons, check-ins, map, sandboxes (signer routes are token-authorised: see esign.int.test.ts)
  { name: 'W4-10 library folders', method: 'get', path: () => '/documents/library/folders', list: true },
  { name: 'W4-10 library items of victim company', method: 'get', path: (fx) => `/documents/library/items?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'W4-10 envelopes of victim company', method: 'get', path: (fx) => `/esign/envelopes?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'W4-10 unknown envelope', method: 'get', path: () => '/esign/envelopes/00000000-0000-4000-8000-000000000001' },
  { name: 'W4-10 unknown envelope audit', method: 'get', path: () => '/esign/envelopes/00000000-0000-4000-8000-000000000001/audit' },
  { name: 'W4-10 void unknown envelope', method: 'post', path: () => '/esign/envelopes/00000000-0000-4000-8000-000000000001/void', body: () => ({}) },
  { name: 'W4-10 buttons on victim company', method: 'get', path: (fx) => `/buttons?object=company&placement=RECORD&recordId=${fx.victim.companyId}`, list: true },
  { name: 'W4-10 check-in at victim company', method: 'post', path: () => '/check-ins', body: (fx) => ({ object: 'company', id: fx.victim.companyId, location: { lat: 6.5, lng: 3.3 } }) },
  { name: 'W4-10 check-in history of victim company', method: 'get', path: (fx) => `/check-ins/history?object=company&id=${fx.victim.companyId}`, list: true },
  { name: 'W4-10 map points', method: 'get', path: () => '/map/points?object=company', list: true },
  { name: 'W4-10 generate for victim company', method: 'post', path: () => '/documents/generate', body: (fx) => ({ templateId: '00000000-0000-4000-8000-000000000001', object: 'company', recordId: fx.victim.companyId }) },
  { name: 'W4-10 list sandboxes', method: 'get', path: () => '/sandboxes', list: true },
  { name: 'W4-10 sandbox export', method: 'get', path: () => '/sandboxes/export', list: true },
  { name: 'W4-10 unknown sandbox', method: 'get', path: () => '/sandboxes/00000000-0000-4000-8000-000000000001' },
  { name: 'W4-10 deploy unknown sandbox', method: 'post', path: () => '/sandboxes/00000000-0000-4000-8000-000000000001/deploy', body: () => ({}) },
  // ---- W4-9: compliance (consent, DND, DSAR, retention, legal hold, registers)
  { name: 'W49 consent of victim person', method: 'get', path: (fx) => `/consent/people/${fx.victim.personId}` },
  { name: 'W49 grant consent for victim person', method: 'post', path: (fx) => `/consent/people/${fx.victim.personId}/grant`, body: () => ({ purpose: 'marketing', channel: 'EMAIL' }) },
  { name: 'W49 withdraw consent for victim person', method: 'post', path: (fx) => `/consent/people/${fx.victim.personId}/withdraw`, body: () => ({ purpose: 'marketing', channel: 'EMAIL' }) },
  { name: 'W49 canContact victim person', method: 'post', path: () => '/consent/check', body: (fx) => ({ personId: fx.victim.personId, channel: 'EMAIL', purpose: 'service' }) },
  { name: 'W49 list DND', method: 'get', path: () => '/consent/dnd', list: true, skip: ['otherProgramme'] },
  { name: 'W49 consent settings', method: 'get', path: () => '/consent/settings', list: true, skip: ['otherProgramme'] },
  { name: 'W49 list DSARs', method: 'get', path: () => '/privacy/dsar', list: true },
  { name: 'W49 DSAR for victim person', method: 'post', path: () => '/privacy/dsar', body: (fx) => ({ type: 'ACCESS', personId: fx.victim.personId }) },
  { name: 'W49 unknown DSAR export', method: 'get', path: () => '/privacy/dsar/00000000-0000-4000-8000-000000000001/export' },
  { name: 'W49 legal hold on victim company', method: 'post', path: () => '/compliance/legal-holds', body: (fx) => ({ name: 'x', scopeType: 'RECORD', targetObject: 'company', targetId: fx.victim.companyId }) },
  { name: 'W49 legal hold on victim person', method: 'post', path: () => '/compliance/legal-holds', body: (fx) => ({ name: 'x', scopeType: 'PERSON', targetId: fx.victim.personId }) },
  { name: 'W49 unknown hold events', method: 'get', path: () => '/compliance/legal-holds/00000000-0000-4000-8000-000000000001/events' },
  { name: 'W49 unknown retention policy run', method: 'post', path: () => '/compliance/retention/policies/00000000-0000-4000-8000-000000000001/run', body: () => ({ dryRun: true }) },
  { name: 'W49 list certificates', method: 'get', path: () => '/compliance/certificates', list: true },
  { name: 'W49 encrypted fields', method: 'get', path: () => '/compliance/encrypted-fields', list: true, skip: ['otherProgramme'] },
  { name: 'W49 transfer register', method: 'get', path: () => '/compliance/registers/transfers', list: true },
  { name: 'W49 sub-processors', method: 'get', path: () => '/compliance/registers/sub-processors', list: true },
  { name: 'W49 DPIAs', method: 'get', path: () => '/compliance/registers/dpias', list: true },
  { name: 'W49 DPAs', method: 'get', path: () => '/compliance/registers/dpas', list: true },
  { name: 'W49 consent records via generic API', method: 'get', path: () => '/records/consentRecord?limit=50', list: true },
  { name: 'W49 legal holds via generic API', method: 'get', path: () => '/records/legalHold?limit=50', list: true },
];
