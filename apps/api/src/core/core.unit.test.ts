import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EncryptionService } from './crypto/encryption.service';
import { badRequest, parse, toProblem } from './http/problem';
import { normaliseSort, decodeCursor, encodeCursor } from './records/query';
import { collectPaths } from './records/records.service';
import { RecordWriteHookRegistry } from './records/write-hooks';
import { slugify } from './tenancy/provisioning.service';
import { toDate } from './db/db.service';

describe('encryption', () => {
  const enc = new EncryptionService({ ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') } as never);
  it('round-trips and detects tampering', () => {
    const c = enc.encrypt('secret value');
    expect(c).not.toContain('secret');
    expect(enc.decrypt(c)).toBe('secret value');
    expect(enc.encrypt('x')).not.toBe(enc.encrypt('x'));
    const parts = c.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => enc.decrypt(parts.join('.'))).toThrow();
  });
  it('rejects a bad key length', () => {
    expect(() => new EncryptionService({ ENCRYPTION_KEY: 'c2hvcnQ=' } as never)).toThrow(/32 bytes/);
  });
});

describe('problem details', () => {
  it('maps validation and http errors to RFC 7807', () => {
    const p = toProblem(badRequest('nope', [{ field: 'a', message: 'bad' }]));
    expect(p).toMatchObject({ status: 400, title: 'Bad Request', errors: [{ field: 'a', message: 'bad' }] });
    expect(() => parse(z.object({ a: z.string() }), {})).toThrow();
    expect(toProblem(new Error('db password leaked')).detail).toBe('Unexpected error');
    expect(toProblem({ cause: { code: '23505' } } as never).status).toBe(409);
  });
});

describe('records helpers', () => {
  it('normalises sort strings', () => {
    expect(normaliseSort('name:asc,createdAt:desc')).toEqual([{ field: 'name', direction: 'asc' }, { field: 'createdAt', direction: 'desc' }]);
    expect(normaliseSort(undefined)).toEqual([]);
  });
  it('cursor is bound to its sort signature', () => {
    const c = encodeCursor('a:asc,id:asc', ['x', null]);
    expect(decodeCursor(c, 'a:asc,id:asc')).toEqual(['x', null]);
    expect(() => decodeCursor(c, 'b:asc,id:asc')).toThrow();
    expect(() => decodeCursor('garbage', 'a')).toThrow();
  });
  it('collects filter paths', () => {
    expect(collectPaths({ and: [{ a: { eq: 1 } }, { or: [{ 'b.c': { eq: 1 } }, { not: { d: { eq: 1 } } }] }] })).toEqual(['a', 'b.c', 'd']);
  });
  it('hook registry orders hooks and filters by object and op', async () => {
    const r = new RecordWriteHookRegistry();
    const calls: string[] = [];
    r.register({ id: 'b', ops: ['create'], order: 2, run: () => { calls.push('b'); } });
    r.register({ id: 'a', objects: ['x'], ops: ['create', 'update'], order: 1, run: () => { calls.push('a'); } });
    r.register({ id: 'c', objects: ['y'], ops: ['create'], run: () => { calls.push('c'); } });
    expect(() => r.register({ id: 'a', ops: [], run: () => undefined })).toThrow();
    const base = { ctx: {} as never, tx: {} as never, before: null, patch: {} };
    await r.run({ ...base, object: 'x', op: 'create' });
    await r.run({ ...base, object: 'x', op: 'delete' });
    expect(calls).toEqual(['a', 'b']);
  });
  it('slugify and timestamp parsing', () => {
    expect(slugify('Acme Corp!')).toBe('acme-corp');
    expect(slugify('ñ')).toMatch(/^[a-z0-9-]{3,}$/);
    expect(toDate('2026-11-27 01:14:15.945+00').toISOString()).toBe('2026-11-27T01:14:15.945Z');
    expect(toDate('2026-11-27 03:14:15+02').toISOString()).toBe('2026-11-27T01:14:15.000Z');
  });
});
