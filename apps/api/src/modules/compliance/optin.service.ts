import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { notFound, parse, ProblemException } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { normaliseContactPoint } from '../consent/subjects';
import { ConsentService } from '../consent/consent.service';
import { OPTIN_MESSENGER, type OptinMessenger } from './optin-messenger';

export const OPTIN_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
export type OptinChannel = (typeof OPTIN_CHANNELS)[number];
export const OPTIN_TTL_DAYS = 7;
/** One send run is capped so a click cannot start tens of thousands of messages. */
export const OPTIN_BATCH_MAX = 500;

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const PREFIX = 'koi_';

/** `koi_<tenant id without dashes>_<secret>`: the tenant rides in the link so the confirm page needs no login. */
export const formatOptinToken = (tenantId: string, secret: string): string => `${PREFIX}${tenantId.replaceAll('-', '')}_${secret}`;
export function parseOptinToken(token: string): { tenantId: string } | null {
  const m = /^koi_([0-9a-f]{32})_([A-Za-z0-9_-]{24,})$/.exec(token);
  if (!m) return null;
  const h = m[1]!;
  return { tenantId: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` };
}

const SendBody = z.object({
  channel: z.enum(OPTIN_CHANNELS),
  purpose: z.string().trim().min(1).max(100).default('marketing'),
  /** Specific contacts, or leave empty to ask everyone with no consent record. */
  personIds: z.array(z.string().uuid()).max(OPTIN_BATCH_MAX).optional(),
});

const optinUrl = (token: string): string => `${(process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '')}/optin/${token}`;

/** Double opt-in: ask a contact to confirm, and only a confirmed click writes the consent grant (with evidence). */
@Injectable()
export class OptinService {
  constructor(
    private readonly dbs: DbService,
    private readonly consent: ConsentService,
    @Optional() @Inject(OPTIN_MESSENGER) private readonly messenger?: OptinMessenger,
  ) {}

  /** Which channels this workspace can actually send an opt-in on (the page explains what to set up for the others). */
  get available(): boolean {
    return !!this.messenger;
  }

  async send(ctx: RequestContext, input: unknown) {
    const body = parse(SendBody, input);
    if (!this.messenger) throw new ProblemException(503, 'Service Unavailable', 'Opt-in requests need an email or messaging channel to be set up', undefined, 'not-available');
    const business = (await row<{ name: string }>(this.dbs.ownerDb, sql`select name from tenant where id = ${ctx.tenantId}`))?.name ?? '';
    const people = await this.dbs.withTenantTx(ctx, async (tx) => {
      const ids = body.personIds?.length
        ? (await rows<{ id: string }>(tx, sql`select id from person where deleted_at is null and id = any(${`{${body.personIds.join(',')}}`}::uuid[])`)).map((r) => r.id)
        : (
            await rows<{ id: string }>(
              tx,
              sql`select p.id from person p where p.deleted_at is null
                  and not exists (select 1 from consent_record c where c.person_id = p.id and c.deleted_at is null and c.channel in (${body.channel}, 'ALL'))
                  and not exists (select 1 from optin_request o where o.person_id = p.id and o.channel = ${body.channel} and o.status = 'pending' and o.expires_at > now())
                order by p.created_at desc limit ${OPTIN_BATCH_MAX}`,
            )
          ).map((r) => r.id);
      const out: { id: string; first: string; address: string | null }[] = [];
      for (const id of ids) {
        const a = await this.consent.addressesOf(tx, ctx, id);
        const name = await row<{ first: string | null }>(tx, sql`select name->>'firstName' as first from person where id = ${id}`);
        const raw = body.channel === 'EMAIL' ? a?.emails[0] : a?.phones[0];
        const address = raw ? normaliseContactPoint(raw, body.channel, a?.defaultCountry ?? 'NG') : null;
        out.push({ id, first: name?.first?.trim() || '', address });
      }
      return out;
    });

    const result = { requested: people.length, sent: 0, skippedNoAddress: 0, alreadyConsented: 0, failed: 0 };
    for (const p of people) {
      if (!p.address) { result.skippedNoAddress++; continue; }
      // A contact who already said yes does not need asking again.
      const standing = await this.dbs.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from consent_record where person_id = ${p.id} and deleted_at is null and status = 'GRANTED' and channel in (${body.channel}, 'ALL') and purpose = ${body.purpose}`));
      if (standing) { result.alreadyConsented++; continue; }
      const secret = randomBytes(24).toString('base64url');
      const token = formatOptinToken(ctx.tenantId, secret);
      const reqId = await this.dbs.withTenantTx(ctx, async (tx) => {
        await tx.execute(sql`update optin_request set status = 'expired' where person_id = ${p.id} and channel = ${body.channel} and status = 'pending'`);
        const r = await row<{ id: string }>(tx, sql`insert into optin_request (tenant_id, person_id, channel, purpose, address, token_hash, requested_by, expires_at)
          values (${ctx.tenantId}, ${p.id}, ${body.channel}, ${body.purpose}, ${p.address}, ${sha(token)}, ${ctx.memberId}, now() + make_interval(days => ${OPTIN_TTL_DAYS})) returning id`);
        return r!.id;
      });
      const sent = await this.messenger.send(ctx.tenantId, { channel: body.channel, to: p.address, firstName: p.first || 'there', business, link: optinUrl(token) }).catch((e: Error) => ({ ok: false as const, error: e.message }));
      await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sent.ok
        ? sql`update optin_request set sent_at = now() where id = ${reqId}`
        : sql`update optin_request set status = 'failed', error = ${sent.error.slice(0, 300)} where id = ${reqId}`));
      if (sent.ok) result.sent++; else result.failed++;
    }
    return result;
  }

  /** Recent requests with their state, newest first. */
  async list(ctx: RequestContext, opts: { limit?: number } = {}) {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<{ id: string; person_id: string; channel: string; purpose: string; status: string; error: string | null; sent_at: string | null; confirmed_at: string | null; created_at: string }>(tx, sql`
        select id, person_id, channel, purpose, status, error, sent_at, confirmed_at, created_at from optin_request order by created_at desc limit ${Math.min(opts.limit ?? 50, 200)}`));
    return r.map((x) => ({ id: x.id, personId: x.person_id, channel: x.channel, purpose: x.purpose, status: x.status, error: x.error, sentAt: x.sent_at ? toIso(x.sent_at) : null, confirmedAt: x.confirmed_at ? toIso(x.confirmed_at) : null, createdAt: toIso(x.created_at) }));
  }

  /** Counts for the consent page: how many are waiting, confirmed in the last 30 days, and how many could not be sent. */
  async summary(ctx: RequestContext) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ pending: number; confirmed: number; failed: number }>(tx, sql`
      select count(*) filter (where status = 'pending' and expires_at > now())::int as pending,
        count(*) filter (where status = 'confirmed' and confirmed_at > now() - interval '30 days')::int as confirmed,
        count(*) filter (where status = 'failed' and created_at > now() - interval '30 days')::int as failed from optin_request`));
    return { pending: r?.pending ?? 0, confirmed: r?.confirmed ?? 0, failed: r?.failed ?? 0, available: this.available };
  }

  /* ---------- public confirm page ---------- */

  private async find(token: string) {
    const parsed = parseOptinToken(token);
    if (!parsed) throw notFound('This link is not valid');
    const ctx = systemContext(parsed.tenantId);
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string; person_id: string; channel: string; purpose: string; status: string; expires_at: string }>(tx, sql`select id, person_id, channel, purpose, status, expires_at from optin_request where token_hash = ${sha(token)}`));
    if (!r) throw notFound('This link is not valid');
    return { ctx, r };
  }

  async view(token: string) {
    const { ctx, r } = await this.find(token);
    const business = (await row<{ name: string }>(this.dbs.ownerDb, sql`select name from tenant where id = ${ctx.tenantId}`))?.name ?? '';
    const expired = r.status === 'pending' && new Date(r.expires_at) < new Date();
    return { business, channel: r.channel, purpose: r.purpose, status: expired ? 'expired' : r.status };
  }

  async confirm(token: string, meta: { ip?: string }) {
    const { ctx, r } = await this.find(token);
    if (r.status === 'confirmed') return { status: 'confirmed' as const };
    if (r.status !== 'pending' || new Date(r.expires_at) < new Date()) throw new ProblemException(410, 'Gone', 'This link has expired. Ask the business to send a new one.', undefined, 'link-expired');
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const claimed = await row<{ id: string }>(tx, sql`update optin_request set status = 'confirmed', confirmed_at = now(), confirm_ip = ${meta.ip ?? null} where id = ${r.id} and status = 'pending' returning id`);
      if (!claimed) return;
      await this.consent.grant({ ...ctx, userName: 'Contact (opt-in link)' }, tx, {
        personId: r.person_id, purpose: r.purpose, channel: r.channel, source: 'double_opt_in', ipAddress: meta.ip, textVersion: 'optin-v1',
        evidence: { requestId: r.id, confirmedVia: 'link' },
      });
    });
    return { status: 'confirmed' as const };
  }

  /** Daily: pending requests past their expiry are marked so the page counts stay honest. */
  async expireStale(): Promise<number> {
    const tenants = await rows<{ id: string }>(this.dbs.ownerDb, sql`select id from tenant where status = 'active'`);
    let n = 0;
    for (const t of tenants) {
      const r = await this.dbs.withTenantTx(systemContext(t.id), (tx) => tx.execute(sql`update optin_request set status = 'expired' where status = 'pending' and expires_at < now()`));
      n += r.rowCount ?? 0;
    }
    return n;
  }
}

