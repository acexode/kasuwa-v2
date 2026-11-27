import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { AppSecrets } from './secrets.service';
import { cronMatches, eventMatches } from './trigger.service';
import { readTarEntry } from './marketplace/tarball';
import { guardHost } from './runtime/function-runtime';

function tarOf(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 'utf8');
    h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${Buffer.byteLength(content).toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(h, Buffer.from(content), Buffer.alloc((512 - (Buffer.byteLength(content) % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

describe('cron matching', () => {
  const at = (iso: string) => new Date(iso);
  it('matches wildcards, lists, ranges and steps', () => {
    expect(cronMatches('* * * * *', at('2026-11-27T10:15:00Z'))).toBe(true);
    expect(cronMatches('15 10 * * *', at('2026-11-27T10:15:00Z'))).toBe(true);
    expect(cronMatches('16 10 * * *', at('2026-11-27T10:15:00Z'))).toBe(false);
    expect(cronMatches('*/5 * * * *', at('2026-11-27T10:15:00Z'))).toBe(true);
    expect(cronMatches('*/4 * * * *', at('2026-11-27T10:15:00Z'))).toBe(false);
    expect(cronMatches('0,15,30 8-18 * * 1-5', at('2026-11-27T10:15:00Z'))).toBe(true); // a Friday
    expect(cronMatches('0 0 * * 0', at('2026-11-29T00:00:00Z'))).toBe(true); // Sunday as 0
    expect(cronMatches('0 0 * * 7', at('2026-11-29T00:00:00Z'))).toBe(true); // Sunday as 7
    expect(cronMatches('bad', at('2026-11-27T10:15:00Z'))).toBe(false);
    expect(cronMatches('*/0 * * * *', at('2026-11-27T10:15:00Z'))).toBe(false);
  });
  it('matches event patterns', () => {
    expect(eventMatches('record.*', 'record.created')).toBe(true);
    expect(eventMatches('record.created', 'record.updated')).toBe(false);
    expect(eventMatches('*.created', 'record.created')).toBe(true);
  });
});

describe('app secrets', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  it('round-trips and uses a fresh iv each time', () => {
    const s = new AppSecrets(key);
    const a = s.encrypt('hunter2');
    expect(a).not.toContain('hunter2');
    expect(s.decrypt(a)).toBe('hunter2');
    expect(s.encrypt('hunter2')).not.toBe(a);
    expect(s.decrypt(s.encrypt(''))).toBe('');
  });
  it('rejects tampering and wrong keys', () => {
    const s = new AppSecrets(key);
    const blob = s.encrypt('hunter2').split('.');
    blob[3] = Buffer.from('x'.repeat(7)).toString('base64url');
    expect(() => s.decrypt(blob.join('.'))).toThrow();
    expect(() => new AppSecrets(Buffer.alloc(32, 9).toString('base64')).decrypt(s.encrypt('x'))).toThrow();
    expect(() => new AppSecrets('c2hvcnQ=')).toThrow(/32 bytes/);
  });
});

describe('tarball reader', () => {
  it('finds the manifest inside package/', () => {
    const tgz = tarOf({ 'package/package.json': '{}', 'package/kasuwa.manifest.json': '{"a":1}', 'package/dist/x.js': 'x' });
    const e = readTarEntry(tgz, (n) => n.endsWith('/kasuwa.manifest.json'));
    expect(e?.data.toString()).toBe('{"a":1}');
    expect(readTarEntry(tgz, (n) => n.endsWith('/missing.json'))).toBeNull();
  });
});

describe('guarded fetch', () => {
  it('performs allowed requests outside the sandbox and refuses the rest', async () => {
    const seen: string[] = [];
    const fake = (async (u: URL | string) => { seen.push(String(u)); return new Response('{"ok":true}', { status: 200, headers: { 'x-a': 'b' } }); }) as typeof fetch;
    const host = guardHost(async () => 'other', ['api.example.com'], fake, async () => ['93.184.216.34']);
    expect(await host('fetch', ['https://api.example.com/v1'])).toMatchObject({ status: 200, ok: true, text: '{"ok":true}', headers: { 'x-a': 'b' } });
    expect(seen).toEqual(['https://api.example.com/v1']);
    await expect(host('fetch', ['https://169.254.169.254/latest'])).rejects.toThrow(/blocked/);
    expect(await host('kv.get', ['k'])).toBe('other');
  });
});
