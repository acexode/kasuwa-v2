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
  method: 'get' | 'post' | 'patch' | 'delete';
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
];
