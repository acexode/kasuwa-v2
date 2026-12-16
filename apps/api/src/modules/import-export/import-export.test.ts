import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { systemContext } from '../../core/request-context/request-context';
import { demoObjects, MemoryGateway } from '../common/memory-gateway';
import type { FieldMeta } from '../common/records-gateway';
import { CsvParser, csvLine, parseCsv } from './csv';
import { coerceField, minorToMajor, parseDate, valueToCell } from './field-values';
import { autoMap, buildRecord, dedupKey, failureText, runImport, validateMapping, type ImportCounters, type RowError } from './import-engine';
import { createGridWriter, listSheets, readRows, type SourceRow } from './spreadsheet';

const field = (type: FieldMeta['type'], extra: Partial<FieldMeta> = {}): FieldMeta => ({ id: 'x', apiName: 'x', label: 'X', type, ...extra });
const ctx = systemContext('00000000-0000-0000-0000-000000000001');

describe('csv', () => {
  it('parses quotes, embedded newlines, CRLF, BOM and semicolons', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\r\n"line1\nline2",z\r\n')).toEqual([
      ['a', 'b'], ['x, y', 'he said "hi"'], ['line1\nline2', 'z'],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,b,\n,,\n')).toEqual([['a', 'b', ''], ['', '', '']]);
  });
  it('is chunk-boundary safe', () => {
    const text = 'a,"b ""q"" c"\r\n1,2\r\n';
    const out: string[][] = [];
    const p = new CsvParser(',');
    for (const ch of text) p.push(ch, (r) => out.push(r));
    p.end((r) => out.push(r));
    expect(out).toEqual([['a', 'b "q" c'], ['1', '2']]);
  });
  it('writes with escaping and formula neutralising', () => {
    expect(csvLine(['a,b', 'q"q', '=SUM(A1)', 5, null])).toBe('"a,b","q""q",\'=SUM(A1),5,\r\n');
    expect(csvLine(['-12.5'])).toBe('-12.5\r\n');
  });
});

describe('coerceField', () => {
  it('handles scalars', () => {
    expect(coerceField(field('NUMBER'), '1,200')).toEqual({ ok: true, value: 1200 });
    expect(coerceField(field('NUMBER'), '1.5').ok).toBe(false);
    expect(coerceField(field('BOOLEAN'), 'Yes')).toEqual({ ok: true, value: true });
    expect(coerceField(field('BOOLEAN'), 'maybe').ok).toBe(false);
    expect(coerceField(field('TEXT'), '  ')).toEqual({ ok: true, value: null });
  });
  it('parses dates in DMY by default and rejects impossible dates', () => {
    expect(parseDate('03/04/2026')).toBe('2026-04-03');
    expect(parseDate('03/04/2026', 'MDY')).toBe('2026-03-04');
    expect(parseDate('2026-02-30')).toBeNull();
    expect(parseDate(new Date('2026-05-06T00:00:00Z'))).toBe('2026-05-06');
  });
  it('matches select options by label or value', () => {
    const f = field('SELECT', { options: [{ value: 'FINTECH', label: 'Fintech' }] });
    expect(coerceField(f, 'fintech')).toEqual({ ok: true, value: 'FINTECH' });
    expect(coerceField(f, 'Bank').ok).toBe(false);
    const m = field('MULTI_SELECT', { options: [{ value: 'A', label: 'Alpha' }, { value: 'B', label: 'Beta' }] });
    expect(coerceField(m, 'alpha; B')).toEqual({ ok: true, value: ['A', 'B'] });
  });
  it('converts money to minor units without float error', () => {
    expect(coerceField(field('CURRENCY'), '1500.50')).toEqual({ ok: true, value: { amountMinor: '150050', currencyCode: 'NGN' } });
    expect(coerceField(field('CURRENCY'), 'USD 10.1')).toEqual({ ok: true, value: { amountMinor: '1010', currencyCode: 'USD' } });
    expect(coerceField(field('CURRENCY'), '0.07')).toEqual({ ok: true, value: { amountMinor: '7', currencyCode: 'NGN' } });
    expect(minorToMajor('150050')).toBe('1500.50');
    expect(minorToMajor('7')).toBe('0.07');
  });
  it('builds composites from scalars and sub-fields', () => {
    expect(coerceField(field('FULL_NAME'), 'Ada Obi Eze')).toEqual({ ok: true, value: { firstName: 'Ada Obi', lastName: 'Eze' } });
    expect(coerceField(field('EMAILS'), 'A@x.com; b@x.com')).toEqual({ ok: true, value: { primaryEmail: 'a@x.com', additionalEmails: ['b@x.com'] } });
    expect(coerceField(field('EMAILS'), 'nope').ok).toBe(false);
    expect(coerceField(field('FULL_NAME'), { firstName: 'A', lastName: 'B' })).toEqual({ ok: true, value: { firstName: 'A', lastName: 'B' } });
    expect(coerceField(field('PHONES'), '0803 123 4567')).toMatchObject({ ok: true, value: { primaryPhoneNumber: '08031234567' } });
  });
  it('round-trips through valueToCell', () => {
    const cur = field('CURRENCY');
    const cell = valueToCell(cur, { amountMinor: '150050', currencyCode: 'NGN' });
    expect(coerceField(cur, cell)).toEqual({ ok: true, value: { amountMinor: '150050', currencyCode: 'NGN' } });
  });
});

describe('mapping', () => {
  const [person, company] = demoObjects();
  it('auto-maps headers to fields and sub-fields', () => {
    const m = autoMap(['First Name', 'Last name', 'Email', 'Job title', 'Unknown col'], person!);
    expect(m.map((x) => x.target)).toEqual(['name.firstName', 'name.lastName', 'emails.primaryEmail', 'jobTitle', null]);
  });
  it('validates mapping', () => {
    expect(validateMapping([{ column: 0, target: 'nope' }], person!)).toHaveLength(1);
    expect(validateMapping([{ column: 0, target: 'name' }, { column: 1, target: 'name' }], person!)).toHaveLength(1);
  });
  it('collects per-field errors and enforces required', () => {
    const r = buildRecord(['', 'abc', 'maybe'], [{ column: 0, target: 'name' }, { column: 1, target: 'employees' }, { column: 2, target: 'icp' }], company!, {});
    expect(r.errors).toHaveLength(3);
  });
  it('computes dedup keys', () => {
    expect(dedupKey({ emails: { primaryEmail: ' A@X.com ' } }, ['emails.primaryEmail'])).toBe(dedupKey({ emails: { primaryEmail: 'a@x.com' } }, ['emails.primaryEmail']));
    expect(dedupKey({ emails: {} }, ['emails.primaryEmail'])).toBeNull();
  });
});

async function* gen(rows: unknown[][]): AsyncGenerator<SourceRow> {
  for (let i = 0; i < rows.length; i++) yield { rowNumber: i + 1, cells: rows[i]! };
}

describe('runImport', () => {
  const setup = () => {
    const gw = new MemoryGateway(demoObjects());
    const person = demoObjects()[0]!;
    const mapping = [{ column: 0, target: 'name' }, { column: 1, target: 'emails.primaryEmail' }, { column: 2, target: 'city' }];
    return { gw, person, mapping };
  };
  const base = (s: ReturnType<typeof setup>, rows: unknown[][], dedup: 'create' | 'skip' | 'update', extra = {}) => ({
    rows: gen(rows), headerRow: 1, mapping: s.mapping, object: s.person, gateway: s.gw, ctx, options: { dedup }, ...extra,
  });
  const data = [['Name', 'Email', 'City'], ['Ada Obi', 'ada@x.com', 'Lagos'], ['Bola Ade', 'bola@x.com', 'Abuja'], ['Ada Obi', 'ADA@x.com', 'Kano'], ['Bad', 'not-an-email', 'X']];

  it('skips duplicates inside the file and against existing data, rejects bad rows', async () => {
    const s = setup();
    s.gw.seed('person', [{ name: { firstName: 'Bola', lastName: 'Ade' }, emails: { primaryEmail: 'bola@x.com', additionalEmails: [] } }]);
    const rejects: RowError[] = [];
    const c = await runImport(base(s, data, 'skip', { onReject: async (e: RowError[]) => void rejects.push(...e) }));
    expect(c).toMatchObject({ processed: 4, created: 1, skipped: 2, errors: 1 });
    expect(rejects[0]).toMatchObject({ rowNumber: 5 });
    expect(rejects[0]!.message).toMatch(/not a valid email/);
  });
  it('updates existing records on match', async () => {
    const s = setup();
    const [existing] = s.gw.seed('person', [{ name: { firstName: 'Old', lastName: 'Name' }, emails: { primaryEmail: 'ada@x.com', additionalEmails: [] }, city: 'Old' }]);
    const c = await runImport(base(s, data.slice(0, 4), 'update'));
    expect(c).toMatchObject({ created: 1, updated: 2 });
    expect(s.gw.tables.get('person')!.find((r) => r.id === existing!.id)!.city).toBe('Kano');
  });
  it('skips lines that are entirely empty instead of creating empty records', async () => {
    const s = setup();
    const c = await runImport(base(s, [data[0]!, ['Ada Obi', 'ada@x.com', 'Lagos'], ['', '', ''], ['  ', null, ''], ['Bola Ade', 'bola@x.com', 'Abuja']], 'create'));
    expect(c).toMatchObject({ processed: 4, created: 2, skipped: 2, errors: 0 });
  });
  it('explains a refused record with its field errors, not the exception name', () => {
    expect(failureText({ message: 'Problem Exception', detail: 'Validation failed', errors: [{ field: 'name.firstName', message: 'is too long' }] })).toBe('name.firstName: is too long');
    expect(failureText({ message: 'Problem Exception', detail: 'Not allowed' })).toBe('Not allowed');
    expect(failureText(new Error('boom'))).toBe('boom');
  });
  it('creates everything in create mode', async () => {
    const s = setup();
    const c = await runImport(base(s, data.slice(0, 4), 'create'));
    expect(c.created).toBe(3);
  });
  it('handles 100k+ rows in batches and resumes after a stop', async () => {
    const s = setup();
    const total = 100_500;
    const rows: unknown[][] = [['Name', 'Email', 'City']];
    for (let i = 0; i < total; i++) rows.push([`P ${i}`, `p${i}@x.com`, 'Lagos']);
    const lookups = { n: 0 };
    const orig = s.gw.query.bind(s.gw);
    s.gw.query = async (...a) => { lookups.n++; return orig(...a); };
    // Use create mode for speed here (no lookups); then verify resume skipping with checkpoints.
    let lastRow = 0;
    const counters: ImportCounters = { processed: 0, created: 0, updated: 0, skipped: 0, errors: 0 };
    let batches = 0;
    await runImport({
      ...base(s, rows, 'create', { counters }),
      options: { dedup: 'create', batchSize: 1000 },
      onBatch: async (_c: ImportCounters, last: number) => { lastRow = last; batches++; },
      shouldStop: () => batches === 40,
    });
    expect(counters.created).toBe(40_000);
    const resumed = await runImport({
      ...base(s, rows, 'create', { counters, resumeAfterRow: lastRow }),
      options: { dedup: 'create', batchSize: 1000 },
    });
    expect(resumed.created).toBe(total);
    expect(s.gw.tables.get('person')!.length).toBe(total);
  }, 120_000);
});

describe('spreadsheet io', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kasuwa-s2-'));
  it('round-trips CSV and XLSX through the writer and reader', async () => {
    const rows = [['Name', 'Note'], ['Ada', 'multi\nline, "quoted"'], ['Bola', '']];
    for (const [fmt, ext] of [['CSV', 'csv'], ['XLSX', 'xlsx']] as const) {
      const p = join(dir, `t.${ext}`);
      const w = createGridWriter(fmt, p);
      for (const r of rows) await w.writeRow(r);
      await w.finish();
      const got: unknown[][] = [];
      for await (const r of readRows(p, ext)) got.push(r.cells.map((c) => (c === null ? '' : c)));
      expect(got[0]).toEqual(['Name', 'Note']);
      expect(got[1]).toEqual(['Ada', 'multi\nline, "quoted"']);
      if (ext === 'xlsx') expect(await listSheets(p, 'xlsx')).toEqual(['Export']);
    }
  });
  it('reads a CSV file with BOM', async () => {
    const p = join(dir, 'bom.csv');
    writeFileSync(p, '﻿a,b\n1,2\n');
    const got: unknown[][] = [];
    for await (const r of readRows(p, 'csv')) got.push(r.cells);
    expect(got).toEqual([['a', 'b'], ['1', '2']]);
    expect(readFileSync(p, 'utf8').length).toBeGreaterThan(0);
  });
});
