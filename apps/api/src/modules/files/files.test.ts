import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { TimelineActivityService } from '../timeline/timeline.service';
import { checkUpload, compressImage, DOWNLOAD_FILE_FLAG, sanitiseFileName, sniffImageType, UPLOAD_FILE_FLAG } from './file-policy';
import { FilesService } from './files.service';
import { LocalDiskStorage, signDownloadToken, verifyDownloadToken } from './storage';

async function readAll(s: NodeJS.ReadableStream): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of s) parts.push(Buffer.from(c as Buffer));
  return Buffer.concat(parts);
}

describe('file policy (pure)', () => {
  it('enforces allowlist and size', () => {
    expect(checkUpload('a.pdf', 'application/pdf', 10)).toBeNull();
    expect(checkUpload('a.svg', 'image/svg+xml', 10)).toMatch(/not allowed/);
    expect(checkUpload('a.pdf', 'application/pdf', 0)).toMatch(/empty/);
    expect(checkUpload('a.pdf', 'application/pdf', 100, { maxBytes: 50 })).toMatch(/limit/);
  });
  it('sanitises names', () => {
    expect(sanitiseFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitiseFileName('C:\\x\\a:b?.txt')).toBe('a_b_.txt');
    expect(sanitiseFileName('...')).toBe('file');
  });
  it('signs and verifies download tokens', () => {
    const t = signDownloadToken('s', 'abc', Date.now() + 1000);
    expect(verifyDownloadToken('s', t)).toEqual({ fileId: 'abc' });
    expect(verifyDownloadToken('other', t)).toBeNull();
    expect(verifyDownloadToken('s', t.replace('abc', 'abd'))).toBeNull();
    expect(verifyDownloadToken('s', signDownloadToken('s', 'abc', Date.now() - 1))).toBeNull();
    expect(verifyDownloadToken('s', 'garbage')).toBeNull();
  });
  it('compresses a large image and leaves non-images alone', async () => {
    const sharp = (await import('sharp')).default;
    // Noisy image so the original is big enough to recompress.
    const raw = Buffer.alloc(3000 * 2000 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919) % 251;
    const png = await sharp(raw, { raw: { width: 3000, height: 2000, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    expect(sniffImageType(png)).toBe('image/png');
    const out = await compressImage(png, 'image/png', { maxDimension: 1000 });
    expect(out.compressed).toBe(true);
    expect(out.data.length).toBeLessThan(png.length);
    const meta = await sharp(out.data).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(1000);
    const txt = Buffer.from('hello'.repeat(100000));
    expect((await compressImage(txt, 'text/plain')).compressed).toBe(false);
  });
});

describe('FilesService (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let other: TestTenant;
  let dir: string;
  let svc: FilesService;
  const target = { object: 'company', id: crypto.randomUUID() };

  beforeAll(async () => {
    dbs = makeDbService();
    dir = await mkdtemp(join(tmpdir(), 'kasuwa-files-'));
    svc = new FilesService(dbs, new TimelineActivityService(dbs), new LocalDiskStorage(join(dir, 'store')), {
      spoolDir: join(dir, 'spool'), signingSecret: 'test-secret', compress: false,
    });
    t = await createTestTenant(dbs);
    other = await createTestTenant(dbs);
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dropTestTenant(dbs, other.tenantId);
    await dbs.onApplicationShutdown();
    await rm(dir, { recursive: true, force: true });
  });

  it('uploads in one request, attaches to the record, lists, signs a download and serves it', async () => {
    const data = Buffer.from('hello kasuwa');
    const f = await svc.upload(t.ctx(), { name: 'notes.txt', mimeType: 'text/plain', data, target });
    expect(f.size).toBe(data.length);
    expect(f.attachmentId).toBeTruthy();
    expect((await svc.listForTarget(t.ctx(), target)).map((x) => x.id)).toEqual([f.id]);
    const tl = await new TimelineActivityService(dbs).list(t.ctx(), target);
    expect(tl.map((e) => e.name)).toContain('linked-attachment.created');

    const { url } = await svc.downloadUrl(t.ctx(), f.id);
    const token = url.split('/').pop()!;
    const dl = await svc.openDownload(token);
    expect(dl.name).toBe('notes.txt');
    expect((await readAll(dl.stream)).toString()).toBe('hello kasuwa');
    await expect(svc.openDownload(token.slice(0, -2) + 'xx')).rejects.toThrow(/invalid or expired/);
  });

  it('resumes a chunked upload after a dropped chunk response', async () => {
    const data = Buffer.from('0123456789abcdefghij');
    const s = await svc.startUpload(t.ctx(), { name: 'big.csv', mimeType: 'text/csv', size: data.length, target });
    const a = await svc.appendChunk(t.ctx(), s.id, 0, data.subarray(0, 8));
    expect(a.received).toBe(8);
    // client "lost" the response and retries the same chunk, then re-asks for the offset
    await expect(svc.appendChunk(t.ctx(), s.id, 0, data.subarray(0, 8))).rejects.toThrow(/Offset mismatch/);
    const resumed = await svc.getSession(t.ctx(), s.id);
    expect(resumed.received).toBe(8);
    await svc.appendChunk(t.ctx(), s.id, resumed.received, data.subarray(8, 15));
    await expect(svc.appendChunk(t.ctx(), s.id, 15, Buffer.alloc(10))).rejects.toThrow(/exceeds/);
    const done = await svc.appendChunk(t.ctx(), s.id, 15, data.subarray(15));
    expect(done.status).toBe('complete');
    const dl = await svc.openDownload((await svc.downloadUrl(t.ctx(), done.fileId!)).url.split('/').pop()!);
    expect((await readAll(dl.stream)).toString()).toBe(data.toString());
    await expect(svc.appendChunk(t.ctx(), s.id, 20, Buffer.from('x'))).rejects.toThrow(/complete/);
  });

  it('rejects disallowed types, enforces flags, aborts, and isolates tenants', async () => {
    await expect(svc.startUpload(t.ctx(), { name: 'x.svg', mimeType: 'image/svg+xml', size: 5 })).rejects.toThrow(/not allowed/);
    // Enforced only once the flags exist in the shared registry (see requireFlag).
    const enforced = (ALL_PERMISSION_FLAGS as string[]).includes(UPLOAD_FILE_FLAG);
    const noUpload = t.ctx(0, { permissionFlags: new Set([DOWNLOAD_FILE_FLAG]) });
    if (enforced) await expect(svc.startUpload(noUpload, { name: 'a.txt', mimeType: 'text/plain', size: 3 })).rejects.toThrow(/UPLOAD_FILE/);
    const f = await svc.upload(t.ctx(), { name: 'p.txt', mimeType: 'text/plain', data: Buffer.from('abc') });
    const noDownload = t.ctx(0, { permissionFlags: new Set([UPLOAD_FILE_FLAG]) });
    if (enforced) await expect(svc.downloadUrl(noDownload, f.id)).rejects.toThrow(/DOWNLOAD_FILE/);
    await expect(svc.getFile(other.ctx(), f.id)).rejects.toThrow();

    const s = await svc.startUpload(t.ctx(), { name: 'z.txt', mimeType: 'text/plain', size: 10 });
    await svc.appendChunk(t.ctx(), s.id, 0, Buffer.from('12345'));
    await svc.abort(t.ctx(), s.id);
    await expect(svc.appendChunk(t.ctx(), s.id, 5, Buffer.from('12345'))).rejects.toThrow(/aborted/);

    await svc.remove(t.ctx(), f.id);
    await expect(svc.getFile(t.ctx(), f.id)).rejects.toThrow();
  });
});
