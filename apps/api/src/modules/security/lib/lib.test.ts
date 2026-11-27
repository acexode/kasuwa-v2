import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, generateBackupCodes, hashBackupCode, hotp, otpauthUri, totp, verifyTotp } from './totp';
import { isPasswordExpired, validatePassword, DEFAULT_PASSWORD_POLICY } from './password-policy';
import { InvalidCidrError, isIpAllowed, normaliseAllowlist, parseCidr } from './ip-allowlist';
import { isLocked, progressiveDelayMs, recordFailure } from './lockout';
import { generateApiKey, parseApiKey, sha256 } from './tokens';

const RFC_SECRET = Buffer.from('12345678901234567890');

describe('totp', () => {
  it('matches the RFC 4226 HOTP vectors', () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => hotp(RFC_SECRET, i))).toEqual(['755224', '287082', '359152', '969429', '338314', '254676']);
  });
  it('matches the RFC 6238 vector at t=59', () => {
    expect(totp(base32Encode(RFC_SECRET), 59_000)).toBe('287082');
  });
  it('base32 round-trips', () => {
    const b = Buffer.from('hello world!!');
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
  });
  it('accepts the current and adjacent steps, rejects others', () => {
    const s = base32Encode(RFC_SECRET);
    const now = 1_700_000_000_000;
    expect(verifyTotp(s, totp(s, now), 0, now)).not.toBeNull();
    expect(verifyTotp(s, totp(s, now - 30_000), 0, now)).not.toBeNull();
    expect(verifyTotp(s, totp(s, now - 120_000), 0, now)).toBeNull();
    expect(verifyTotp(s, 'abcdef', 0, now)).toBeNull();
  });
  it('rejects replays of an already used step', () => {
    const s = base32Encode(RFC_SECRET);
    const now = 1_700_000_000_000;
    const step = verifyTotp(s, totp(s, now), 0, now)!;
    expect(verifyTotp(s, totp(s, now), step, now)).toBeNull();
    expect(verifyTotp(s, totp(s, now - 30_000), step, now)).toBeNull();
  });
  it('builds an otpauth uri', () => {
    const u = otpauthUri({ secret: 'ABC', account: 'a@b.co', issuer: 'Kasuwa' });
    expect(u).toMatch(/^otpauth:\/\/totp\/Kasuwa:a%40b\.co\?/);
    expect(u).toContain('secret=ABC');
  });
  it('makes 10 distinct normalisable backup codes', () => {
    const codes = generateBackupCodes();
    expect(new Set(codes).size).toBe(10);
    expect(hashBackupCode(codes[0]!)).toBe(hashBackupCode(codes[0]!.toUpperCase().replace('-', ' ')));
  });
});

describe('password policy', () => {
  const p = { ...DEFAULT_PASSWORD_POLICY, minLength: 8, requireUpper: true, requireDigit: true, requireSymbol: true };
  it('lists violations', () => {
    expect(validatePassword(p, 'abc')).toHaveLength(4);
    expect(validatePassword(p, 'Abcdef1!')).toEqual([]);
  });
  it('detects expiry', () => {
    const now = new Date('2026-06-01');
    expect(isPasswordExpired({ ...p, expiryDays: 30 }, new Date('2026-04-01'), now)).toBe(true);
    expect(isPasswordExpired({ ...p, expiryDays: 30 }, new Date('2026-05-25'), now)).toBe(false);
    expect(isPasswordExpired(p, new Date('2000-01-01'), now)).toBe(false);
  });
});

describe('ip allowlist', () => {
  it('allows everything when empty', () => expect(isIpAllowed([], '1.2.3.4')).toBe(true));
  it('matches CIDRs and single IPs', () => {
    const l = ['10.0.0.0/8', '203.0.113.7', '2001:db8::/32'];
    expect(isIpAllowed(l, '10.5.6.7')).toBe(true);
    expect(isIpAllowed(l, '203.0.113.7')).toBe(true);
    expect(isIpAllowed(l, '203.0.113.8')).toBe(false);
    expect(isIpAllowed(l, '2001:db8::1')).toBe(true);
    expect(isIpAllowed(l, '2001:dead::1')).toBe(false);
    expect(isIpAllowed(l, '::ffff:10.1.1.1')).toBe(true);
  });
  it('denies a missing or garbage IP when a list exists', () => {
    expect(isIpAllowed(['10.0.0.0/8'], undefined)).toBe(false);
    expect(isIpAllowed(['10.0.0.0/8'], 'nope')).toBe(false);
  });
  it('validates entries', () => {
    expect(() => parseCidr('10.0.0.0/33')).toThrow(InvalidCidrError);
    expect(() => parseCidr('foo')).toThrow(InvalidCidrError);
    expect(normaliseAllowlist(['1.2.3.4'])).toEqual(['1.2.3.4/32']);
  });
});

describe('lockout', () => {
  it('delays progressively and caps', () => {
    expect([0, 1, 2, 3, 4, 5].map(progressiveDelayMs)).toEqual([0, 0, 0, 1000, 2000, 4000]);
    expect(progressiveDelayMs(40)).toBe(30_000);
  });
  it('locks on the 10th failure for 15 minutes, then restarts the count', () => {
    let s = { failures: 0, lastFailedAt: null as Date | null, lockedUntil: null as Date | null };
    const t0 = new Date('2026-01-01T00:00:00Z');
    for (let i = 0; i < 9; i++) s = recordFailure(s, t0);
    expect(isLocked(s, t0)).toBe(false);
    s = recordFailure(s, t0);
    expect(isLocked(s, t0)).toBe(true);
    expect(s.lockedUntil!.getTime() - t0.getTime()).toBe(15 * 60_000);
    const later = new Date(t0.getTime() + 16 * 60_000);
    expect(isLocked(s, later)).toBe(false);
    expect(recordFailure(s, later).failures).toBe(1);
  });
});

describe('api keys', () => {
  it('round-trips and stores only a hash', () => {
    const k = generateApiKey();
    const parsed = parseApiKey(k.token)!;
    expect(parsed.prefix).toBe(k.prefix);
    expect(sha256(parsed.secret)).toBe(k.secretHash);
  });
  it('rejects malformed tokens', () => {
    expect(parseApiKey('ksw_short')).toBeNull();
    expect(parseApiKey('abc')).toBeNull();
  });
});
