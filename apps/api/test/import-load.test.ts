import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { JobsService } from '../src/modules/common/jobs.service';
import { api, signup, startApp, type TestTenant } from './helpers/app';

/**
 * Load test for the contacts import worker. Opt-in (`LOAD_TEST=1`, optional `LOAD_ROWS`) because it takes minutes.
 * Prints rows/second; asserts only that every row was handled.
 */
process.env.WORKER_INLINE = 'true';
const ROWS = Number(process.env.LOAD_ROWS ?? 100_000);
let app: NestExpressApplication;
let a: TestTenant;

beforeAll(async () => {
  if (!process.env.LOAD_TEST) return;
  app = await startApp();
  await app.get(JobsService).startWorkers();
  a = await signup(app);
});
afterAll(async () => void (await app?.close()));

describe.skipIf(!process.env.LOAD_TEST)('import load', () => {
  it(`imports ${ROWS} contacts through the real worker`, async () => {
    const lines = ['First Name,Last Name,Email,Phone,City'];
    for (let i = 0; i < ROWS; i++) lines.push(`First${i},Last${i},load${i}@example.com,+2348${String(10000000 + i).slice(-8)},City${i % 50}`);
    const path = join(mkdtempSync(join(tmpdir(), 'kasuwa-load-')), 'contacts.csv');
    writeFileSync(path, lines.join('\n'));
    const A = api(app, a.token, a.slug);
    const up = await request(app.getHttpServer()).post('/api/v1/imports').set('Authorization', `Bearer ${a.token}`).set('X-Kasuwa-Tenant', a.slug).field('object', 'person').attach('file', path);
    expect(up.status).toBe(201);
    const id = up.body.data.id;
    const pre = (await A.get(`/imports/${id}/preview`)).body.data;
    await A.raw('put' as never, `/imports/${id}/config`).send({ headerRow: 1, mapping: pre.suggestedMapping, options: { dedup: process.env.LOAD_DEDUP ?? 'create' } });
    const t0 = Date.now();
    expect((await A.post(`/imports/${id}/start`)).status).toBe(202);
    let last = 0;
    for (;;) {
      // Poll the table, not the API: the run outlasts the 15-minute access token.
      const j = (await app.get(DbService).withTenantTx(systemContext(a.tenantId), (tx) => row<Record<string, number | string>>(tx, sql`select status, total_rows as "totalRows", processed_rows as "processedRows", created_rows as "createdRows", error_rows as "errorRows" from import_job where id = ${id}`)))!;
      if (Number(j.processedRows) - last >= 10000) { last = Number(j.processedRows); console.log(`[load] ${j.processedRows} rows at ${((Date.now() - t0) / 1000).toFixed(0)}s, heap ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)}MB`); }
      if (j.status === 'DONE' || j.status === 'FAILED') {
        const secs = (Date.now() - t0) / 1000;
        console.log(`[load] ${j.status}: ${JSON.stringify(j)} in ${secs.toFixed(1)}s = ${(ROWS / secs).toFixed(0)} rows/s, rss ${(process.memoryUsage().rss / 1e6).toFixed(0)}MB`);
        expect(j.status).toBe('DONE');
        expect(Number(j.createdRows) + Number(j.errorRows)).toBe(ROWS);
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }, 3_600_000);
});
