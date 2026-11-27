import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { ChatApiError, createClient, isEmail, mergeMessages, type ChatMessage } from '../src/client';
import { CATALOGUES, pickLocale } from '../src/i18n';

const msg = (id: string, at: string, from: ChatMessage['from'] = 'agent'): ChatMessage => ({ id, from, text: id, at });

describe('bundle', () => {
  it('stays under 50 KB gzipped', async () => {
    const out = await build({ entryPoints: [fileURLToPath(new URL('../src/widget.ts', import.meta.url))], bundle: true, minify: true, format: 'iife', target: 'es2019', write: false, logLevel: 'silent' });
    const code = out.outputFiles[0]!.contents;
    const gz = gzipSync(code).length;
    expect(gz).toBeLessThan(50 * 1024);
    // Far below the budget in practice; this guards against a dependency sneaking in.
    expect(gz).toBeLessThan(12 * 1024);
  });

  it('has no external dependencies in the bundle', async () => {
    const out = await build({ entryPoints: [fileURLToPath(new URL('../src/widget.ts', import.meta.url))], bundle: true, write: false, metafile: true, format: 'iife', logLevel: 'silent' });
    const inputs = Object.keys(out.metafile!.inputs);
    expect(inputs.every((i) => i.startsWith('src/'))).toBe(true);
  });
});

describe('api client', () => {
  const calls: { url: string; init: { method?: string; headers?: Record<string, string>; body?: unknown } }[] = [];
  const fake = (responses: { ok?: boolean; status?: number; body: unknown }[]) => async (url: string, init?: unknown) => {
    calls.push({ url, init: (init ?? {}) as (typeof calls)[number]["init"] });
    const r = responses.shift()!;
    return { ok: r.ok ?? true, status: r.status ?? 200, json: async () => r.body };
  };

  it('starts a session, then sends the session header on later calls', async () => {
    calls.length = 0;
    const c = createClient('https://api.example.com/', 'tok123', fake([{ body: { data: { sessionToken: 'sess-abcdefghijklmnopqrstu' } } }, { body: { data: { messages: [], agentTyping: false } } }, { body: { data: { messageId: 'm1' } } }]));
    expect(await c.start({ name: 'Ada' })).toBe('sess-abcdefghijklmnopqrstu');
    expect(calls[0]!.url).toBe('https://api.example.com/api/v1/public/webchat/tok123/sessions');
    expect(calls[0]!.init.headers!['x-webchat-session']).toBeUndefined();
    await c.poll('2026-01-01T00:00:00.000Z');
    expect(calls[1]!.url).toContain('/messages?after=2026-01-01T00%3A00%3A00.000Z');
    expect(calls[1]!.init.headers!['x-webchat-session']).toBe('sess-abcdefghijklmnopqrstu');
    await c.send('hello');
    expect(JSON.parse(calls[2]!.init.body as string)).toEqual({ text: 'hello' });
  });

  it('raises ChatApiError with the server detail', async () => {
    const c = createClient('https://x', 't', fake([{ ok: false, status: 429, body: { detail: 'Slow down a little' } }]));
    await expect(c.poll()).rejects.toMatchObject({ status: 429, message: 'Slow down a little' });
    await expect(createClient('https://x', 't', fake([{ ok: false, status: 500, body: {} }])).config()).rejects.toBeInstanceOf(ChatApiError);
  });

  it('uploads the raw file with its own content type and an encoded name', async () => {
    calls.length = 0;
    const c = createClient('https://x', 't', fake([{ body: { data: { fileId: 'f1', name: 'a b.png' } } }]));
    await c.upload({ name: 'a b.png', type: 'image/png', blob: new Blob(['x']) });
    expect(calls[0]!.init.headers).toMatchObject({ 'content-type': 'image/png', 'x-file-name': 'a%20b.png' });
  });
});

describe('helpers', () => {
  it('merges polled messages without duplicates, in order', () => {
    const a = [msg('1', '2026-01-01T10:00:00Z'), msg('2', '2026-01-01T10:01:00Z')];
    expect(mergeMessages(a, [msg('2', '2026-01-01T10:01:00Z'), msg('3', '2026-01-01T10:02:00Z')]).map((m) => m.id)).toEqual(['1', '2', '3']);
    expect(mergeMessages(a, [msg('1', '2026-01-01T10:00:00Z')])).toBe(a);
    expect(mergeMessages(a, [msg('0', '2026-01-01T09:00:00Z')]).map((m) => m.id)).toEqual(['0', '1', '2']);
  });
  it('validates emails', () => {
    expect(isEmail('a@b.co')).toBe(true);
    expect(isEmail('a@b')).toBe(false);
    expect(isEmail('a b@c.d')).toBe(false);
  });
  it('picks a catalogue and has the same keys in every language', () => {
    expect(pickLocale('fr', undefined).send).toBe('Envoyer');
    expect(pickLocale(undefined, 'pcm').send).toBe('Send am');
    expect(pickLocale('xx', undefined).send).toBe('Send');
    expect(pickLocale(undefined, 'fr-FR').send).toBe('Envoyer');
    const keys = Object.keys(CATALOGUES.en!).sort();
    for (const [lang, c] of Object.entries(CATALOGUES)) expect(Object.keys(c).sort(), lang).toEqual(keys);
  });
});
