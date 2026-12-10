import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { INBOUND_DOMAIN } from '../mail-common/tokens';
import { sql } from 'drizzle-orm';
import { SMTPServer } from 'smtp-server';
import MailComposer from 'nodemailer/lib/mail-composer';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { normalizeEmail } from '../mail-common/addresses';
import { withTenantOwnerTx } from '../mail-common/owner-tx';
import { ImportService, type ChannelRow } from './import.service';
import { parseMime } from './parse';

export type InboundPayloadParser = (body: unknown) => Promise<{ raw: Buffer; recipients: string[] }>;

/** SES receipt rule -> SNS notification carrying the raw message (`content`) and `mail.destination`. */
export const parseSesInbound: InboundPayloadParser = async (body) => {
  const b = body as { Message?: string; content?: string; mail?: { destination?: string[] } };
  const msg = typeof b.Message === 'string' ? (JSON.parse(b.Message) as typeof b) : b;
  if (!msg.content) throw new Error('SES inbound payload has no content');
  const content = /^[A-Za-z0-9+/=\r\n]+$/.test(msg.content) && !msg.content.includes('From:') ? Buffer.from(msg.content, 'base64') : Buffer.from(msg.content);
  return { raw: content, recipients: msg.mail?.destination ?? [] };
};

/** Resend inbound webhook: fields arrive already split, so we rebuild a MIME message from them. */
export const parseResendInbound: InboundPayloadParser = async (body) => {
  const d = ((body as { data?: unknown }).data ?? body) as { from: string; to: string[] | string; subject?: string; text?: string; html?: string; headers?: Record<string, string>; message_id?: string };
  const to = Array.isArray(d.to) ? d.to : [d.to];
  const raw = await new Promise<Buffer>((resolve, reject) =>
    new MailComposer({ from: d.from, to, subject: d.subject, text: d.text, html: d.html, headers: d.headers, messageId: d.message_id }).compile().build((e, b) => (e ? reject(e) : resolve(b))),
  );
  return { raw, recipients: to };
};

@Injectable()
export class SharedInboxService {
  constructor(
    private readonly db: DbService,
    private readonly importer: ImportService,
    @Optional() @Inject(INBOUND_DOMAIN) private readonly inboundDomain: string = process.env.INBOUND_DOMAIN ?? 'inbound.kasuwa.local',
  ) {}

  /** Creates a tenant-scoped shared inbox: team address in, per-channel inbound address out. */
  async create(ctx: RequestContext, input: { teamAddress: string; name?: string }): Promise<{ channelId: string; accountId: string; inboundAddress: string }> {
    const team = normalizeEmail(input.teamAddress);
    const inbound = `inbox-${randomBytes(5).toString('hex')}@${this.inboundDomain}`;
    return this.db.withTenantTx(ctx, async (tx) => {
      const acct = await row<{ id: string }>(
        tx,
        sql`insert into connected_account (tenant_id, owner_member_id, provider, handle, display_name) values (${ctx.tenantId}, null, 'inbound', ${team}, ${input.name ?? team}) returning id`,
      );
      const ch = await row<{ id: string }>(
        tx,
        sql`insert into message_channel (tenant_id, connected_account_id, type, handle, visibility, contact_auto_creation, exclude_non_professional, exclude_groups, exclude_bulk, inbound_address, sync_stage)
            values (${ctx.tenantId}, ${acct!.id}, 'shared_inbox', ${team}, 'share_everything', 'sent_and_received', false, false, true, ${inbound}, 'idle') returning id`,
      );
      await tx.execute(sql`insert into inbound_route (address, tenant_id, channel_id) values (${inbound}, ${ctx.tenantId}, ${ch!.id})`);
      return { channelId: ch!.id, accountId: acct!.id, inboundAddress: inbound };
    });
  }

  /** Every shared inbox of the workspace with its unread count and latest message. The forwarding address is config, so callers pass `withAddress` only for admins. */
  async list(ctx: RequestContext, withAddress: boolean): Promise<{ channelId: string; accountId: string; name: string; teamAddress: string; inboundAddress: string | null; unread: number; lastMessageAt: string | null }[]> {
    const r = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ channel_id: string; account_id: string; display_name: string | null; handle: string; inbound_address: string | null; unread: number; last_message_at: Date | string | null }>(
        tx,
        sql`select c.id as channel_id, c.connected_account_id as account_id, a.display_name, c.handle, c.inbound_address,
              (select count(*)::int from message_channel_association x where x.channel_id = c.id and x.is_read = false and x.is_archived = false) as unread,
              (select max(m.sent_at) from message_channel_association x join message m on m.id = x.message_id where x.channel_id = c.id) as last_message_at
            from message_channel c join connected_account a on a.id = c.connected_account_id
            where c.tenant_id = ${ctx.tenantId} and c.type = 'shared_inbox' order by c.created_at`,
      ),
    );
    return r.map((x) => ({
      channelId: x.channel_id, accountId: x.account_id, name: x.display_name || x.handle, teamAddress: x.handle, inboundAddress: withAddress ? x.inbound_address : null,
      unread: x.unread, lastMessageAt: x.last_message_at ? new Date(x.last_message_at).toISOString() : null,
    }));
  }

  async routeFor(address: string): Promise<{ tenant_id: string; channel_id: string } | undefined> {
    return row<{ tenant_id: string; channel_id: string }>(this.db.ownerDb, sql`select tenant_id, channel_id from inbound_route where address = ${normalizeEmail(address)}`);
  }

  /** Delivers one raw message to the shared inbox(es) addressed by `recipients`. Unknown recipients are ignored. */
  async ingest(raw: Buffer, recipients: string[]): Promise<{ delivered: number; ignored: number }> {
    let delivered = 0;
    let ignored = 0;
    for (const rcpt of new Set(recipients.map(normalizeEmail))) {
      const route = await this.routeFor(rcpt);
      if (!route) {
        ignored++;
        continue;
      }
      const ctx = systemContext(route.tenant_id);
      const parsed = await parseMime(raw, `inbound:${rcpt}:${randomBytes(6).toString('hex')}`);
      // Provider message ids must be stable for dedupe: prefer the Message-ID header.
      if (parsed.headerMessageId) parsed.providerMessageId = `inbound:${parsed.headerMessageId}`;
      const out = await withTenantOwnerTx(this.db, route.tenant_id, async (tx) => {
        const ch = await row<ChannelRow>(
          tx,
          sql`select c.*, a.owner_member_id, a.aliases from message_channel c join connected_account a on a.id = c.connected_account_id where c.id = ${route.channel_id}`,
        );
        return this.importer.importMessage(tx, ctx.actor, ch!, parsed, []);
      });
      if (out.status === 'imported') delivered++;
      else ignored++;
    }
    return { delivered, ignored };
  }

  async ingestPayload(parser: InboundPayloadParser, body: unknown): Promise<{ delivered: number; ignored: number }> {
    const { raw, recipients } = await parser(body);
    return this.ingest(raw, recipients);
  }

  /** Dev/inbound SMTP listener: accepts mail only for registered inbound addresses. */
  startSmtpListener(port: number, host = '127.0.0.1'): Promise<{ port: number; stop: () => Promise<void> }> {
    const server = new SMTPServer({
      authOptional: true,
      disabledCommands: ['AUTH', 'STARTTLS'],
      onRcptTo: (address, _session, cb) => {
        this.routeFor(address.address).then((r) => cb(r ? null : Object.assign(new Error('Mailbox unavailable'), { responseCode: 550 })), (e) => cb(e));
      },
      onData: (stream, session, cb) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          this.ingest(Buffer.concat(chunks), session.envelope.rcptTo.map((r) => r.address)).then(() => cb(), (e) => cb(e as Error));
        });
      },
    });
    return new Promise((resolve) => {
      server.listen(port, host, () => {
        const actual = (server.server.address() as { port: number }).port;
        resolve({ port: actual, stop: () => new Promise<void>((r) => server.close(() => r())) });
      });
    });
  }
}
