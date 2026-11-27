import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { certificatePdf, stampPdf, validateValue } from './stamp';
import { chainHash, hashOtp, hashToken, newOtp, otpMatches, signerToken, verifyChain, verifySignerToken } from './tokens';

const T = '0190a1b2-0000-7000-8000-000000000001';
const S = '0190a1b2-0000-7000-8000-000000000002';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('signing tokens', () => {
  it('round-trips and rejects tampering, wrong secrets and junk', () => {
    const tok = signerToken('secret', T, S);
    expect(verifySignerToken('secret', tok)).toEqual({ tenantId: T, signerId: S });
    expect(verifySignerToken('other', tok)).toBeNull();
    expect(verifySignerToken('secret', `${tok}x`)).toBeNull();
    expect(verifySignerToken('secret', tok.replace(/^./, 'A'))).toBeNull();
    expect(verifySignerToken('secret', 'nodot')).toBeNull();
    expect(verifySignerToken('', tok)).toBeNull();
    expect(verifySignerToken('secret', 'x'.repeat(500))).toBeNull();
    expect(hashToken(tok)).toMatch(/^[0-9a-f]{64}$/);
  });
  it('is deterministic so a reminder reuses the same link', () => {
    expect(signerToken('s', T, S)).toBe(signerToken('s', T, S));
    expect(signerToken('s', T, S)).not.toBe(signerToken('s', T, T));
  });
});

describe('otp', () => {
  it('generates six digits and binds the hash to the signer', () => {
    for (let i = 0; i < 50; i++) expect(newOtp()).toMatch(/^\d{6}$/);
    const h = hashOtp('k', S, '123456');
    expect(otpMatches('k', S, '123456', h)).toBe(true);
    expect(otpMatches('k', S, ' 123456 ', h)).toBe(true);
    expect(otpMatches('k', S, '123457', h)).toBe(false);
    expect(otpMatches('k', T, '123456', h)).toBe(false);
    expect(otpMatches('k2', S, '123456', h)).toBe(false);
  });
});

describe('audit chain', () => {
  const mk = () => {
    const evs: Parameters<typeof verifyChain>[0] = [];
    let prev: string | null = null;
    for (const [i, type] of ['created', 'sent', 'signed'].entries()) {
      const e = { prevHash: prev, type, signerId: null, ip: i ? '10.0.0.1' : null, at: `2026-11-30T10:0${i}:00.000Z`, detail: { i } };
      const hash = chainHash(e);
      evs.push({ ...e, hash });
      prev = hash;
    }
    return evs;
  };
  it('verifies an intact chain and pinpoints edits, deletions and reordering', () => {
    expect(verifyChain(mk())).toEqual({ ok: true });
    const edited = mk();
    edited[1]!.ip = '6.6.6.6';
    expect(verifyChain(edited)).toEqual({ ok: false, brokenAt: 1 });
    const gap = mk();
    gap.splice(1, 1);
    expect(verifyChain(gap).ok).toBe(false);
    const swapped = mk();
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    expect(verifyChain(swapped).ok).toBe(false);
  });
});

describe('signature values', () => {
  it('validates typed, drawn, date and text values', () => {
    expect(validateValue('SIGNATURE', { kind: 'typed', text: 'Ada' })).toBeNull();
    expect(validateValue('SIGNATURE', { kind: 'typed', text: '  ' })).toBeTruthy();
    expect(validateValue('SIGNATURE', { kind: 'typed', text: 'x'.repeat(81) })).toBeTruthy();
    expect(validateValue('SIGNATURE', { kind: 'drawn', imageDataUrl: PNG })).toBeNull();
    expect(validateValue('SIGNATURE', { kind: 'drawn', imageDataUrl: 'data:image/jpeg;base64,AAAA' })).toBeTruthy();
    expect(validateValue('SIGNATURE', { kind: 'drawn', imageDataUrl: 'data:image/png;base64,AAAA' })).toBeTruthy();
    expect(validateValue('SIGNATURE', { kind: 'drawn', imageDataUrl: `data:image/png;base64,${Buffer.alloc(70_000, 1).toString('base64')}` })).toBeTruthy();
    expect(validateValue('DATE', { kind: 'date', text: '2026-11-30' })).toBeNull();
    expect(validateValue('DATE', { kind: 'date', text: '30/11/2026' })).toBeTruthy();
    expect(validateValue('TEXT', { kind: 'text', text: 'hello' })).toBeNull();
    expect(validateValue('TEXT', { kind: 'typed', text: 'hello' })).toBeTruthy();
    expect(validateValue('INITIALS', null)).toBeTruthy();
  });
});

describe('stamping and certificate', () => {
  it('draws filled fields onto the right page and skips empty ones', async () => {
    const src = await PDFDocument.create();
    src.addPage([400, 400]);
    src.addPage([400, 400]);
    const bytes = await src.save();
    const out = await stampPdf(bytes, [
      { type: 'SIGNATURE', page: 1, x: 0.1, y: 0.8, w: 0.4, h: 0.1, value: { kind: 'typed', text: 'Ada Lovelace' } },
      { type: 'SIGNATURE', page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.1, value: { kind: 'drawn', imageDataUrl: PNG } },
      { type: 'DATE', page: 5, x: 0, y: 0, w: 0.1, h: 0.1, value: { kind: 'date', text: '2026-11-30' } }, // page does not exist: ignored
      { type: 'TEXT', page: 0, x: 0, y: 0, w: 0.1, h: 0.1, value: null },
    ]);
    expect(out.length).toBeGreaterThan(bytes.length);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
  it('builds a certificate that spills onto extra pages for long trails', async () => {
    const pdf = await certificatePdf({
      envelope: { id: 'e', name: 'Deal', createdAt: 'a', completedAt: 'b', documentHash: 'a'.repeat(64), signedHash: 'b'.repeat(64) },
      signers: [{ name: 'Ada', email: 'a@x.test', role: 'client', signedAt: 'now', ip: '1.2.3.4', userAgent: 'UA', status: 'SIGNED', viewSeconds: 9 }],
      events: Array.from({ length: 120 }, (_, i) => ({ at: `t${i}`, type: 'viewed', who: 'Ada', ip: '1.2.3.4' })),
      chainHead: 'c'.repeat(64),
    });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
  });
});
