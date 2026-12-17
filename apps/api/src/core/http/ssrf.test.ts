import { describe, expect, it } from 'vitest';
import { isPrivateAddress, parsePublicUrl, resolvePublicHost, safeFetch } from './ssrf';

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', 'not-an-ip'])('blocks %s', (a) => {
    expect(isPrivateAddress(a)).toBe(true);
  });
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('allows %s', (a) => {
    expect(isPrivateAddress(a)).toBe(false);
  });
});

describe('parsePublicUrl', () => {
  it.each(['http://localhost/x', 'http://foo.localhost/', 'http://127.1/', 'http://2130706433/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest', 'ftp://example.com/', 'https://u:p@example.com/', 'http://db.internal/'])('rejects %s', (u) => {
    expect(() => parsePublicUrl(u)).toThrow();
  });
  it('accepts a public https url and enforces httpsOnly', () => {
    expect(parsePublicUrl('https://example.com/hook').hostname).toBe('example.com');
    expect(() => parsePublicUrl('http://example.com/', { httpsOnly: true })).toThrow();
  });
});

describe('resolvePublicHost / safeFetch', () => {
  it('refuses a public name that resolves to a private address (rebinding)', async () => {
    await expect(resolvePublicHost(new URL('https://evil.example/'), async () => ['10.0.0.5'])).rejects.toThrow(/private/);
    await expect(resolvePublicHost(new URL('https://evil.example/'), async () => ['8.8.8.8', '127.0.0.1'])).rejects.toThrow(/private/);
  });
  it('safeFetch rejects before connecting when DNS answers privately', async () => {
    await expect(safeFetch('https://evil.example/', { resolve: async () => ['169.254.169.254'] })).rejects.toThrow(/private/);
  });
});
