import { describe, expect, it } from 'vitest';
import type { FieldMeta, ObjectMeta } from '../common/records-gateway';
import { detectPipelineDrop, isOffHours } from './anomaly.service';
import { acceptLlmAnswer, heuristicParse, matchGroupField, parseTimePhrase } from './nl-query';
import { objectQuality, recordQuality, validate } from './quality.logic';
import { gradeFor, nextBestActions, plainExplanation, scoreRecord } from './scoring.logic';
import { cell, columnType, createDriver, DriverNotAvailableError, ident, snake } from './warehouse.drivers';

const NOW = new Date('2026-11-27T12:00:00Z');
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

describe('deal and lead scoring', () => {
  it('scores a healthy late-stage deal high and explains why', () => {
    const s = scoreRecord('DEAL', { stage: 'NEGOTIATION', amount: { amountMinor: 5_000_000 }, pointOfContactId: 'p', companyId: 'c', closeDate: '2026-12-20', updatedAt: days(2) }, {}, undefined, NOW);
    expect(s.score).toBeGreaterThanOrEqual(80);
    expect(s.grade).toBe('A');
    expect(s.reasons.every((r) => r.label && typeof r.points === 'number')).toBe(true);
    expect(s.reasons.find((r) => r.feature === 'stage')?.direction).toBe('positive');
  });

  it('scores a stale, overdue, contactless deal low and flags the negatives', () => {
    const s = scoreRecord('DEAL', { stage: 'QUALIFICATION', closeDate: '2026-09-01', updatedAt: days(120) }, {}, undefined, NOW);
    expect(s.score).toBeLessThan(25);
    expect(s.grade).toBe('D');
    const negatives = s.reasons.filter((r) => r.direction === 'negative').map((r) => r.feature);
    expect(negatives).toEqual(expect.arrayContaining(['contact', 'activity']));
  });

  it('honours tenant weight overrides and zero weights', () => {
    const rec = { stage: 'QUALIFICATION', amount: { amountMinor: 1 }, pointOfContactId: 'p', companyId: 'c', closeDate: '2026-12-20', updatedAt: days(1) };
    const base = scoreRecord('DEAL', rec, {}, undefined, NOW).score;
    const stageHeavy = scoreRecord('DEAL', rec, { stage: 400 }, undefined, NOW).score;
    expect(stageHeavy).toBeLessThan(base);
    const noStage = scoreRecord('DEAL', rec, { stage: 0 }, undefined, NOW);
    expect(noStage.reasons.some((r) => r.feature === 'stage')).toBe(false);
  });

  it('scores leads on contactability, source and freshness', () => {
    const hot = scoreRecord('LEAD', { emails: { primaryEmail: 'a@b.co' }, phones: { primaryPhoneNumber: '0803' }, companyName: 'X', jobTitle: 'CEO', source: 'REFERRAL', rating: 'HOT', updatedAt: days(1) }, {}, undefined, NOW);
    const cold = scoreRecord('LEAD', { source: 'LIST', rating: 'COLD', createdAt: days(90) }, {}, undefined, NOW);
    expect(hot.score).toBeGreaterThan(85);
    expect(cold.score).toBeLessThan(25);
  });

  it('applies grade thresholds and a deterministic explanation fallback', () => {
    expect(gradeFor(80)).toBe('A');
    expect(gradeFor(59)).toBe('C');
    expect(gradeFor(10, { A: 90, B: 80, C: 70 })).toBe('D');
    const s = scoreRecord('ACCOUNT', { idealCustomerProfile: true, annualRecurringRevenue: { amountMinor: 1 } }, {}, undefined, NOW);
    expect(plainExplanation('ACCOUNT', s)).toMatch(/scores \d+\/100/);
  });

  it('suggests next-best actions by priority and none for closed deals', () => {
    const a = nextBestActions('DEAL', { stage: 'PROPOSAL', closeDate: '2026-10-01', updatedAt: days(30) }, null, NOW);
    expect(a[0]!.priority).toBe('high');
    expect(a.map((x) => x.id)).toEqual(expect.arrayContaining(['deal.update-close-date', 'deal.add-contact', 'deal.follow-up', 'deal.set-amount']));
    expect(nextBestActions('DEAL', { stage: 'WON' }, null, NOW)).toEqual([]);
    expect(nextBestActions('LEAD', { updatedAt: days(5) }, { score: 70, grade: 'B', reasons: [] }, NOW).map((x) => x.id)).toContain('lead.call-now');
  });
});

describe('anomaly detectors', () => {
  it('flags a pipeline drop at or beyond the threshold only', () => {
    expect(detectPipelineDrop(1000, 750, { pipelineDropPct: 0.2 })).toEqual({ dropPct: 0.25 });
    expect(detectPipelineDrop(1000, 850, { pipelineDropPct: 0.2 })).toBeNull();
    expect(detectPipelineDrop(1000, 1200, { pipelineDropPct: 0.2 })).toBeNull();
    expect(detectPipelineDrop(0, 0, { pipelineDropPct: 0.2 })).toBeNull();
  });

  it('judges off-hours in the tenant time zone', () => {
    const t = { workStartHour: 6, workEndHour: 22, tz: 'Africa/Lagos' };
    expect(isOffHours(new Date('2026-11-27T02:00:00Z'), t)).toBe(true); // 03:00 Lagos
    expect(isOffHours(new Date('2026-11-27T10:00:00Z'), t)).toBe(false); // 11:00 Lagos
    expect(isOffHours(new Date('2026-11-27T22:30:00Z'), t)).toBe(true); // 23:30 Lagos
  });
});

const f = (apiName: string, type: FieldMeta['type'], extra: Partial<FieldMeta> = {}): FieldMeta => ({ id: apiName, apiName, label: apiName, type, ...extra });
const company: ObjectMeta = {
  id: 'o', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', duplicateCriteria: [],
  fields: [f('id', 'UUID', { isSystem: true }), f('name', 'TEXT', { isNullable: false }), f('emails', 'EMAILS'), f('phones', 'PHONES'), f('domainName', 'LINKS'), f('employees', 'NUMBER'), f('address', 'ADDRESS'), f('createdAt', 'DATE_TIME', { isSystem: true })],
};
const opportunity: ObjectMeta = {
  id: 'p', apiName: 'opportunity', labelSingular: 'Opportunity', labelPlural: 'Opportunities', duplicateCriteria: [],
  fields: [f('name', 'TEXT'), f('amount', 'CURRENCY'), f('closeDate', 'DATE'), f('stage', 'SELECT', { options: [{ value: 'WON', label: 'Won' }, { value: 'LOST', label: 'Lost' }, { value: 'PROPOSAL', label: 'Proposal' }] }), f('createdAt', 'DATE_TIME', { isSystem: true }), f('ownerId', 'RELATION', { relation: { targetObject: 'tenantMember' } })],
};

describe('data quality', () => {
  it('scores completeness and validity per record, weighting required fields double', () => {
    const q = recordQuality(company.fields, { name: 'Acme', emails: { primaryEmail: 'not-an-email' }, employees: 10, phones: { primaryPhoneNumber: '08031234567' } });
    expect(q.missing.map((m) => m.field)).toEqual(expect.arrayContaining(['domainName', 'address']));
    expect(q.invalid.map((m) => m.field)).toEqual(['emails']);
    expect(q.completeness).toBeGreaterThan(40);
    expect(q.completeness).toBeLessThan(100);
    expect(q.validity).toBeLessThan(100);
    expect(recordQuality(company.fields, {}).completeness).toBe(0);
  });

  it('validates by field type', () => {
    expect(validate(f('p', 'PHONES'), { primaryPhoneNumber: '123' })).toMatch(/length/);
    expect(validate(f('l', 'LINKS'), { primaryLinkUrl: 'acme.com' })).toBeNull();
    expect(validate(f('t', 'TEXT'), ' padded ')).toMatch(/spaces/);
    expect(validate(f('d', 'DATE'), 'nonsense')).toMatch(/date/);
    expect(validate(f('e', 'EMAILS'), null)).toBeNull();
  });

  it('aggregates object quality with weakest fields and a distribution', () => {
    const full = { name: 'A', emails: { primaryEmail: 'a@b.co' }, phones: { primaryPhoneNumber: '08031234567' }, domainName: { primaryLinkUrl: 'a.com' }, employees: 5, address: { city: 'Lagos' } };
    const r = objectQuality(company.fields, [full, full, { name: 'B' }]);
    expect(r.records).toBe(3);
    expect(r.distribution).toEqual({ good: 2, fair: 1, poor: 0 });
    expect(r.weakestFields[0]!.missingPct).toBe(33);
    expect(objectQuality(company.fields, []).score).toBe(100);
  });
});

describe('natural-language questions', () => {
  it('parses time phrases', () => {
    expect(parseTimePhrase('deals won last quarter by region')?.rel).toEqual({ direction: 'past', unit: 'quarter', amount: 1 });
    expect(parseTimePhrase('leads in the last 30 days')?.rel).toEqual({ direction: 'past', unit: 'day', amount: 30 });
    expect(parseTimePhrase('revenue this year')?.rel).toEqual({ direction: 'this', unit: 'year' });
    expect(parseTimePhrase('all accounts')).toBeNull();
  });

  it('translates "deals won last quarter by region" into a filtered, grouped chart request', () => {
    const withState: ObjectMeta = { ...opportunity, fields: [...opportunity.fields, f('region', 'TEXT')] };
    const r = heuristicParse('deals won last quarter by region', [withState])!;
    expect(r.source).toBe('heuristic');
    expect(r.request.object).toBe('opportunity');
    expect(r.request.groupBy).toEqual({ field: 'region' });
    expect(JSON.stringify(r.request.filter)).toContain('"stage":{"in":["WON"]}');
    expect(JSON.stringify(r.request.filter)).toContain('"relative":{"direction":"past","unit":"quarter","amount":1}');
    expect(r.request.aggregate).toEqual({ op: 'count' });
  });

  it('sums money for revenue questions and maps region to address.state on accounts', () => {
    const r = heuristicParse('total revenue of won deals this year by month', [opportunity])!;
    expect(r.request.aggregate).toEqual({ op: 'sum', field: 'amount.amountMinor' });
    expect(r.request.groupBy).toEqual({ field: 'closeDate', granularity: 'month' });
    expect(heuristicParse('accounts by region', [company])!.request.groupBy).toEqual({ field: 'address.state' });
    expect(matchGroupField(company, 'nonsense')).toBeNull();
  });

  it('returns null when it cannot find an object, and notes unknown group fields', () => {
    expect(heuristicParse('what is the weather', [company])).toBeNull();
    expect(heuristicParse('deals by galaxy', [opportunity])!.notes[0]).toMatch(/galaxy/);
  });

  it('accepts only LLM answers that match readable metadata', () => {
    const ok = acceptLlmAnswer(JSON.stringify({ object: 'opportunity', aggregate: { op: 'sum', field: 'amount.amountMinor' }, groupBy: { field: 'stage' }, filter: { stage: { eq: 'WON' } } }), [opportunity]);
    expect(ok?.source).toBe('llm');
    expect(acceptLlmAnswer(JSON.stringify({ object: 'opportunity', groupBy: { field: 'secretSalary' } }), [opportunity])).toBeNull();
    expect(acceptLlmAnswer(JSON.stringify({ object: 'opportunity', filter: { and: [{ hiddenField: { eq: 1 } }] } }), [opportunity])).toBeNull();
    expect(acceptLlmAnswer(JSON.stringify({ object: 'payroll' }), [opportunity])).toBeNull();
    expect(acceptLlmAnswer('not json', [opportunity])).toBeNull();
  });
});

describe('warehouse driver helpers', () => {
  it('quotes only safe identifiers and normalises names', () => {
    expect(ident('company')).toBe('"company"');
    expect(() => ident('x"; drop table y; --')).toThrow(/Unsafe/);
    expect(snake('annualRecurringRevenue')).toBe('annual_recurring_revenue');
    expect(snake('1st Place')).toBe('_1st_place');
  });

  it('maps field types to column types and serialises composites', () => {
    expect(columnType('CURRENCY')).toBe('jsonb');
    expect(columnType('NUMBER')).toBe('double precision');
    expect(columnType('DATE_TIME')).toBe('timestamptz');
    expect(cell('jsonb', { a: 1 })).toBe('{"a":1}');
    expect(cell('text', ['a', 'b'])).toBe('["a","b"]');
    expect(cell('double precision', null)).toBeNull();
  });

  it('keeps BigQuery and Snowflake as interface-complete stubs that refuse to run', async () => {
    const bq = createDriver('bigquery', { projectId: 'p', dataset: 'd', credentialsJson: '{}' });
    await expect(bq.test()).rejects.toBeInstanceOf(DriverNotAvailableError);
    await expect(bq.replaceTable('s', 't', [], [])).rejects.toBeInstanceOf(DriverNotAvailableError);
    expect(() => createDriver('snowflake', { account: 'a' })).toThrow();
    expect(() => createDriver('mysql', {})).toThrow(/Unknown/);
  });
});
