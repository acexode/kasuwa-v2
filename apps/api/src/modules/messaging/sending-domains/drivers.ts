import { createHash, createHmac, generateKeyPairSync } from 'node:crypto';
import { resolveCname, resolveMx, resolveTxt } from 'node:dns/promises';
import type { FetchFn } from '../sync/http';

export type DnsRecord = { type: 'TXT' | 'CNAME' | 'MX'; host: string; value: string; priority?: number; purpose: 'dkim' | 'spf' | 'mail_from' | 'dmarc' | 'verification'; verified?: boolean };

export type RegisterResult = { records: DnsRecord[]; dkimPrivateKey?: string; providerId?: string };
export type VerifyResult = { status: 'pending' | 'verified' | 'failed'; records: DnsRecord[] };

/** SES, Resend and a log driver sit behind this. Drivers generate the DNS records and check them. */
export type SendingDomainDriver = {
  name: 'log' | 'ses' | 'resend';
  register(domain: string, selector: string): Promise<RegisterResult>;
  verify(domain: string, selector: string, records: DnsRecord[], providerId?: string): Promise<VerifyResult>;
};

export type DnsResolver = {
  txt(host: string): Promise<string[]>;
  cname(host: string): Promise<string[]>;
  mx(host: string): Promise<{ exchange: string; priority: number }[]>;
};

export const systemDns: DnsResolver = {
  txt: async (h) => (await resolveTxt(h).catch(() => [])).map((c) => c.join('')),
  cname: (h) => resolveCname(h).catch(() => []),
  mx: (h) => resolveMx(h).catch(() => []),
};

export const MAIL_FROM_SUBDOMAIN = 'bounce';

/** Checks one record against live DNS. TXT values are compared after whitespace normalisation. */
export async function checkRecord(r: DnsRecord, dns: DnsResolver): Promise<boolean> {
  const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/^"|"$/g, '').trim().toLowerCase();
  if (r.type === 'TXT') return (await dns.txt(r.host)).some((v) => norm(v).includes(norm(r.value)) || norm(v) === norm(r.value));
  if (r.type === 'CNAME') return (await dns.cname(r.host)).some((v) => norm(v).replace(/\.$/, '') === norm(r.value).replace(/\.$/, ''));
  return (await dns.mx(r.host)).some((m) => norm(m.exchange).replace(/\.$/, '') === norm(r.value).replace(/\.$/, ''));
}

/** Generates DKIM, MAIL-FROM (SPF + MX) and DMARC records locally; verification is done against DNS. */
export class LogDriver implements SendingDomainDriver {
  readonly name = 'log' as const;

  constructor(private readonly dns: DnsResolver = systemDns, private readonly mailFromMx = 'feedback-smtp.kasuwa.local') {}

  async register(domain: string, selector: string): Promise<RegisterResult> {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const p = publicKey.toString('base64');
    return {
      dkimPrivateKey: privateKey,
      records: [
        { type: 'TXT', host: `${selector}._domainkey.${domain}`, value: `v=DKIM1; k=rsa; p=${p}`, purpose: 'dkim' },
        { type: 'MX', host: `${MAIL_FROM_SUBDOMAIN}.${domain}`, value: this.mailFromMx, priority: 10, purpose: 'mail_from' },
        { type: 'TXT', host: `${MAIL_FROM_SUBDOMAIN}.${domain}`, value: `v=spf1 include:${this.mailFromMx} ~all`, purpose: 'spf' },
        { type: 'TXT', host: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`, purpose: 'dmarc' },
      ],
    };
  }

  async verify(_domain: string, _selector: string, records: DnsRecord[]): Promise<VerifyResult> {
    const checked = await Promise.all(records.map(async (r) => ({ ...r, verified: await checkRecord(r, this.dns) })));
    // DMARC is advisory: a domain can send without it. DKIM, SPF and MAIL-FROM MX must all pass.
    const required = checked.filter((r) => r.purpose !== 'dmarc');
    return { status: required.every((r) => r.verified) ? 'verified' : 'pending', records: checked };
  }
}

export class ResendDriver implements SendingDomainDriver {
  readonly name = 'resend' as const;

  constructor(private readonly apiKey: string, private readonly fetchFn: FetchFn = fetch) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`https://api.resend.com${path}`, { method, headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(`Resend ${method} ${path}: ${res.status}`);
    return (await res.json()) as T;
  }

  private static map(records: { record: string; name: string; type: string; value: string; priority?: number; status?: string }[], domain: string): DnsRecord[] {
    return records.map((r) => ({
      type: r.type as DnsRecord['type'], host: r.name.endsWith(domain) ? r.name : `${r.name}.${domain}`, value: r.value, priority: r.priority,
      purpose: r.record === 'DKIM' ? 'dkim' : r.record === 'SPF' ? (r.type === 'MX' ? 'mail_from' : 'spf') : 'verification', verified: r.status === 'verified',
    }));
  }

  async register(domain: string): Promise<RegisterResult> {
    const d = await this.call<{ id: string; records: Parameters<typeof ResendDriver.map>[0] }>('POST', '/domains', { name: domain });
    return { providerId: d.id, records: [...ResendDriver.map(d.records, domain), { type: 'TXT', host: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`, purpose: 'dmarc' }] };
  }

  async verify(domain: string, _selector: string, records: DnsRecord[], providerId?: string): Promise<VerifyResult> {
    if (!providerId) throw new Error('Missing provider domain id');
    await this.call('POST', `/domains/${providerId}/verify`);
    const d = await this.call<{ status: string; records: Parameters<typeof ResendDriver.map>[0] }>('GET', `/domains/${providerId}`);
    const dmarc = records.filter((r) => r.purpose === 'dmarc');
    return { status: d.status === 'verified' ? 'verified' : d.status === 'failed' ? 'failed' : 'pending', records: [...ResendDriver.map(d.records, domain), ...dmarc] };
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s).digest();

/** AWS Signature V4 for the SES v2 REST API (no SDK dependency). */
export function signV4(opts: { method: string; host: string; path: string; body: string; region: string; accessKey: string; secretKey: string; now?: Date }): Record<string, string> {
  const t = (opts.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = t.slice(0, 8);
  const payloadHash = sha(opts.body);
  const canonicalHeaders = `content-type:application/json\nhost:${opts.host}\nx-amz-date:${t}\n`;
  const signed = 'content-type;host;x-amz-date';
  const canonical = [opts.method, opts.path, '', canonicalHeaders, signed, payloadHash].join('\n');
  const scope = `${date}/${opts.region}/ses/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', t, scope, sha(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${opts.secretKey}`, date), opts.region), 'ses'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return { 'content-type': 'application/json', 'x-amz-date': t, authorization: `AWS4-HMAC-SHA256 Credential=${opts.accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}` };
}

export class SesDriver implements SendingDomainDriver {
  readonly name = 'ses' as const;

  constructor(private readonly cfg: { region: string; accessKey: string; secretKey: string }, private readonly fetchFn: FetchFn = fetch, private readonly dns: DnsResolver = systemDns) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const host = `email.${this.cfg.region}.amazonaws.com`;
    const payload = body ? JSON.stringify(body) : '';
    const res = await this.fetchFn(`https://${host}${path}`, { method, headers: signV4({ method, host, path, body: payload, ...this.cfg }), body: payload || undefined });
    if (!res.ok) throw new Error(`SES ${method} ${path}: ${res.status}`);
    return (await res.json()) as T;
  }

  async register(domain: string): Promise<RegisterResult> {
    const r = await this.call<{ DkimAttributes: { Tokens: string[] } }>('POST', '/v2/email/identities', { EmailIdentity: domain, DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' } });
    await this.call('PUT', `/v2/email/identities/${domain}/mail-from`, { MailFromDomain: `${MAIL_FROM_SUBDOMAIN}.${domain}`, BehaviorOnMxFailure: 'USE_DEFAULT_VALUE' });
    const mx = `feedback-smtp.${this.cfg.region}.amazonses.com`;
    return {
      providerId: domain,
      records: [
        ...r.DkimAttributes.Tokens.map((tok) => ({ type: 'CNAME' as const, host: `${tok}._domainkey.${domain}`, value: `${tok}.dkim.amazonses.com`, purpose: 'dkim' as const })),
        { type: 'MX', host: `${MAIL_FROM_SUBDOMAIN}.${domain}`, value: mx, priority: 10, purpose: 'mail_from' },
        { type: 'TXT', host: `${MAIL_FROM_SUBDOMAIN}.${domain}`, value: 'v=spf1 include:amazonses.com ~all', purpose: 'spf' },
        { type: 'TXT', host: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`, purpose: 'dmarc' },
      ],
    };
  }

  async verify(domain: string, _selector: string, records: DnsRecord[]): Promise<VerifyResult> {
    const r = await this.call<{ VerifiedForSendingStatus: boolean; DkimAttributes: { Status: string } }>('GET', `/v2/email/identities/${domain}`);
    const checked = await Promise.all(records.map(async (rec) => ({ ...rec, verified: await checkRecord(rec, this.dns) })));
    const failed = r.DkimAttributes.Status === 'FAILED';
    return { status: r.VerifiedForSendingStatus ? 'verified' : failed ? 'failed' : 'pending', records: checked };
  }
}
