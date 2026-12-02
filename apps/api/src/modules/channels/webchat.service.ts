import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { badRequest, notFound, ProblemException } from '../../core/http/problem';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { FilesService } from '../files/files.service';
import { ConversationsService } from '../inbox/conversations.service';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { InboxEvents } from '../inbox/inbox-events';
import { ChannelAccountsService } from './accounts.service';
import { InboundService } from './inbound.service';
import { ChannelSendService } from './send.service';

type AccRow = { id: string; tenant_id: string; kind: 'WEBCHAT'; provider: string; identifier: string | null; credentials_enc: string | null; config: Record<string, unknown>; programme_id: string | null; name: string };
type SessionRow = { id: string; tenant_id: string; channel_account_id: string; conversation_id: string | null; name: string | null; email: string | null; last_seen_at: string };

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.[\w.]+))$/;
const STALE_MS = 2 * 60_000;

/** Suggested first messages shown as buttons in the widget: at most six, trimmed, one line each, no duplicates. */
export const MAX_QUICK_REPLIES = 6;
export function cleanQuickReplies(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const t = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    if (t && !out.includes(t)) out.push(t);
    if (out.length === MAX_QUICK_REPLIES) break;
  }
  return out;
}

const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex');

export const StartSession = z.object({ name: z.string().max(120).optional(), email: z.string().email().max(320).optional(), phone: z.string().max(40).optional() });

/** The visitor-facing side of the web chat widget. Authenticated by an unguessable per-session token; never exposes internal notes. */
@Injectable()
export class WebchatService implements OnModuleInit {
  private readonly log = new Logger(WebchatService.name);
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    private readonly inbound: InboundService,
    private readonly convs: ConversationsService,
    private readonly files: FilesService,
    private readonly send: ChannelSendService,
    private readonly accounts: ChannelAccountsService,
    private readonly events: InboxEvents,
    @Optional() @Inject(MAILER) private readonly mailer?: Mailer,
  ) {}

  onModuleInit(): void {
    // An agent reply to a visitor who has left the page goes to their inbox instead.
    this.send.onSent(async ({ ctx, conv, message, channel }) => {
      if (channel !== 'WEBCHAT' || message.direction !== 'OUT' || message.sender_type === 'SYSTEM' || !message.body) return;
      const s = await this.db.withTenantTx(ctx, (tx) => row<{ email: string | null; last_seen_at: string; name: string }>(tx, sql`
        select s.email, s.last_seen_at, a.name from webchat_session s join channel_account a on a.id = s.channel_account_id where s.conversation_id = ${conv.id} order by s.created_at desc limit 1`));
      if (!s?.email || Date.now() - new Date(toIso(s.last_seen_at)).getTime() < STALE_MS) return;
      await this.mailer?.send({ to: [s.email], subject: `New reply from ${s.name}`, text: `${message.body}\n\nYou can reply to this message by returning to the chat on our website.` });
    });
  }

  private async limit(key: string, max: number, windowSec: number): Promise<void> {
    const k = `kasuwa:rl:${key}`;
    const n = await this.redis.client.incr(k);
    if (n === 1) await this.redis.client.expire(k, windowSec);
    if (n > max) throw new ProblemException(429, 'Too Many Requests', 'Slow down a little');
  }

  private async account(token: string): Promise<AccRow> {
    const hit = await this.db.withGlobalTx((tx) => row<{ id: string; tenant_id: string }>(tx, sql`select * from kasuwa_channel_by_token(${token})`));
    if (!hit) throw notFound('Chat not found');
    const a = await this.db.withTenantTx(systemContext(hit.tenant_id), (tx) => row<AccRow>(tx, sql`select * from channel_account where id = ${hit.id}`));
    if (!a || a.kind !== 'WEBCHAT') throw notFound('Chat not found');
    return a;
  }

  private async sessionOf(sessionToken: string | undefined): Promise<{ s: SessionRow; ctx: RequestContext; acct: AccRow }> {
    if (!sessionToken || sessionToken.length < 20) throw new ProblemException(401, 'Unauthorized', 'Missing chat session');
    const hit = await this.db.withGlobalTx((tx) => row<{ id: string; tenant_id: string }>(tx, sql`select * from kasuwa_webchat_session_by_hash(${hashToken(sessionToken)})`));
    if (!hit) throw new ProblemException(401, 'Unauthorized', 'Unknown chat session');
    const ctx = systemContext(hit.tenant_id, { type: 'system', id: 'webchat' });
    const out = await this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<SessionRow>(tx, sql`update webchat_session set last_seen_at = now() where id = ${hit.id} returning *`);
      const acct = s ? await row<AccRow>(tx, sql`select * from channel_account where id = ${s.channel_account_id}`) : undefined;
      return { s, acct };
    });
    if (!out.s || !out.acct) throw new ProblemException(401, 'Unauthorized', 'Unknown chat session');
    return { s: out.s, ctx, acct: out.acct };
  }

  /** Public widget settings. `online` is true when an agent is available now. */
  async config(token: string, ip: string) {
    await this.limit(`wc:cfg:${ip}`, 120, 60);
    const a = await this.account(token);
    const ctx = systemContext(a.tenant_id);
    const online = await this.db.withTenantTx(ctx, async (tx) => Number((await row<{ n: string }>(tx, sql`select count(*) n from agent_routing_profile where presence = 'ONLINE'`))!.n) > 0);
    const c = a.config as { greeting?: string; brandColor?: string; title?: string; preChatFields?: string[]; offlineMessage?: string; quickReplies?: unknown };
    return { name: a.name, title: c.title ?? a.name, greeting: c.greeting ?? 'Hi! How can we help?', brandColor: c.brandColor ?? '#2563eb', preChatFields: c.preChatFields ?? ['name', 'email'], offlineMessage: c.offlineMessage ?? 'We are away right now. Leave your email and a message and we will reply.', quickReplies: cleanQuickReplies(c.quickReplies), online };
  }

  async start(token: string, raw: unknown, ip: string) {
    await this.limit(`wc:start:${ip}`, 20, 60);
    const a = await this.account(token);
    const i = StartSession.parse(raw);
    const sessionToken = randomBytes(32).toString('base64url');
    const ctx = systemContext(a.tenant_id);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into webchat_session (tenant_id, channel_account_id, token_hash, name, email, phone) values (${a.tenant_id}, ${a.id}, ${hashToken(sessionToken)}, ${i.name ?? null}, ${i.email ?? null}, ${i.phone ?? null})`));
    return { sessionToken };
  }

  /** A signed-in portal customer opens a chat on the workspace's first live web chat channel. Null when there is none. */
  async startForTenant(tenantId: string, visitor: { name?: string; email?: string }): Promise<{ sessionToken: string; online: boolean } | null> {
    const ctx = systemContext(tenantId);
    const a = await this.db.withTenantTx(ctx, (tx) => row<AccRow>(tx, sql`select * from channel_account where kind = 'WEBCHAT' and status = 'ACTIVE' and deleted_at is null order by created_at limit 1`));
    if (!a) return null;
    const sessionToken = randomBytes(32).toString('base64url');
    const online = await this.db.withTenantTx(ctx, async (tx) => Number((await row<{ n: string }>(tx, sql`select count(*) n from agent_routing_profile where presence = 'ONLINE'`))!.n) > 0);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into webchat_session (tenant_id, channel_account_id, token_hash, name, email) values (${tenantId}, ${a.id}, ${hashToken(sessionToken)}, ${visitor.name ?? null}, ${visitor.email ?? null})`));
    return { sessionToken, online };
  }

  /** Whether the workspace has a live web chat channel at all. */
  async hasChannel(tenantId: string): Promise<boolean> {
    return !!(await this.db.withTenantTx(systemContext(tenantId), (tx) => row(tx, sql`select 1 from channel_account where kind = 'WEBCHAT' and status = 'ACTIVE' and deleted_at is null limit 1`)));
  }

  async post(sessionToken: string | undefined, raw: unknown, ip: string) {
    const body = z.object({ text: z.string().max(4000).optional(), fileId: z.string().uuid().optional() }).refine((b) => b.text?.trim() || b.fileId, 'Say something or attach a file').parse(raw);
    const { s, ctx, acct } = await this.sessionOf(sessionToken);
    await this.limit(`wc:msg:${s.id}`, 30, 60);
    await this.limit(`wc:msg:ip:${ip}`, 120, 60);
    let media: { fileId: string; filename: string; mimeType: string }[] | undefined;
    if (body.fileId) {
      if (!(await this.redis.client.sismember(`kasuwa:wc:files:${s.id}`, body.fileId))) throw badRequest('Unknown file');
      const f = await this.files.getFile(ctx, body.fileId);
      media = [{ fileId: f.id, filename: f.name, mimeType: f.mimeType }];
    }
    return this.deliver(ctx, acct, s, body.text?.trim() ?? '', media);
  }

  private async deliver(ctx: RequestContext, acct: AccRow, s: SessionRow, text: string, media?: { fileId: string; filename: string; mimeType: string }[]) {
    const ev = { kind: 'message' as const, from: s.id, fromName: s.name ?? undefined, externalId: `wc-${randomBytes(9).toString('base64url')}`, text, media, at: new Date().toISOString() };
    const r = await this.inbound.receive(ctx, acct, ev);
    if (!r) throw badRequest('Message not accepted');
    if (r.created || !s.conversation_id) {
      // New thread: label it with the visitor, link a matching contact, remember it on the session.
      await this.db.withTenantTx(ctx, async (tx) => {
        const personId = s.email ? await this.convs.matchPerson(tx, s.email) : null;
        await tx.execute(sql`update conversation set contact_address = ${s.email ?? 'Web visitor'}, subject = ${s.name ?? s.email ?? 'Web visitor'}, person_id = coalesce(${personId}, person_id) where id = ${r.convId}`);
        await tx.execute(sql`update webchat_session set conversation_id = ${r.convId} where id = ${s.id}`);
      });
    }
    // Chat has no carrier driver to parse, so post-processing (lead capture, bot, routing) runs here.
    await this.inbound.afterInbound(ctx, r, acct, this.accounts.drivers.require('WEBCHAT', acct.provider)).catch((e: Error) => this.log.error(`webchat post-processing failed: ${e.message}`));
    return { messageId: r.messageId };
  }

  /** Poll for agent and bot replies. Internal notes never leave the server. */
  async messages(sessionToken: string | undefined, after?: string) {
    const { s, ctx } = await this.sessionOf(sessionToken);
    if (!s.conversation_id) return { messages: [], agentTyping: false };
    return this.db.withTenantTx(ctx, async (tx) => {
      const rs = await rows<{ id: string; direction: string; sender_type: string; body: string | null; media: { fileId?: string; filename?: string; mimeType?: string }[] | null; interactive: unknown; created_at: string }>(tx, sql`
        select id, direction, sender_type, body, media, interactive, created_at from chat_message where conversation_id = ${s.conversation_id} and direction <> 'INTERNAL' and deleted_at is null
        ${after ? sql`and created_at > ${after}::timestamptz` : sql``} order by created_at, id limit 200`);
      const typing = (await this.events.viewers(ctx.tenantId, s.conversation_id!)).some((v) => v.state === 'typing');
      return {
        messages: rs.map((m) => ({ id: m.id, from: m.direction === 'IN' ? 'visitor' : m.sender_type === 'BOT' ? 'bot' : 'agent', text: m.body, media: m.media?.map((x) => ({ name: x.filename, mimeType: x.mimeType, fileId: x.fileId })), interactive: m.interactive, at: toIso(m.created_at) })),
        agentTyping: typing,
      };
    });
  }

  async upload(sessionToken: string | undefined, file: { name: string; mimeType: string; data: Buffer }, ip: string) {
    const { s, ctx } = await this.sessionOf(sessionToken);
    await this.limit(`wc:up:${s.id}`, 10, 300);
    await this.limit(`wc:up:ip:${ip}`, 40, 300);
    if (!ALLOWED_MIME.test(file.mimeType)) throw badRequest('This file type is not allowed');
    if (file.data.length === 0 || file.data.length > MAX_FILE_BYTES) throw badRequest('Files must be between 1 byte and 5 MB');
    const f = await this.files.upload(ctx, { name: file.name.replace(/[\\/]/g, '_').slice(0, 200) || 'file', mimeType: file.mimeType, data: file.data });
    await this.redis.client.sadd(`kasuwa:wc:files:${s.id}`, f.id);
    await this.redis.client.expire(`kasuwa:wc:files:${s.id}`, 86_400);
    return { fileId: f.id, name: f.name, mimeType: f.mimeType, size: f.size };
  }

  /** Nobody is online: take a name, email and message, open a conversation, and email an acknowledgement. */
  async offline(token: string, raw: unknown, ip: string) {
    await this.limit(`wc:off:${ip}`, 5, 600);
    const i = z.object({ name: z.string().max(120).optional(), email: z.string().email().max(320), message: z.string().min(1).max(4000) }).parse(raw);
    const a = await this.account(token);
    const sessionToken = randomBytes(32).toString('base64url');
    const ctx = systemContext(a.tenant_id, { type: 'system', id: 'webchat' });
    const s = await this.db.withTenantTx(ctx, (tx) => row<SessionRow>(tx, sql`insert into webchat_session (tenant_id, channel_account_id, token_hash, name, email) values (${a.tenant_id}, ${a.id}, ${hashToken(sessionToken)}, ${i.name ?? null}, ${i.email}) returning *`));
    await this.deliver(ctx, a, s!, i.message);
    await this.mailer?.send({ to: [i.email], subject: `We received your message - ${a.name}`, text: `Hello${i.name ? ` ${i.name}` : ''},\n\nThanks for getting in touch. We will reply to ${i.email} as soon as we are back.\n\nYour message:\n${i.message}` }).catch((e: Error) => this.log.warn(`offline ack failed: ${e.message}`));
    const notify = (a.config as { notifyEmail?: string }).notifyEmail;
    if (notify) await this.mailer?.send({ to: [notify], subject: `Offline chat message from ${i.name ?? i.email}`, text: `${i.message}\n\nFrom: ${i.name ?? ''} <${i.email}>` }).catch((e: Error) => this.log.warn(`offline notify failed: ${e.message}`));
    return { ok: true, sessionToken };
  }
}
