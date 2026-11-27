import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag, uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AiGateway } from '../ai/gateway/gateway.service';
import { ANSWER_BOT_PORT, type AnswerBotPort } from '../channels/ports';
import { patchSchema } from '../channels/patch';
import { ChannelAccountsService } from '../channels/accounts.service';
import { ChannelSendService } from '../channels/send.service';
import { CHANNEL_KINDS, type ChannelKind } from '../channels/spi';
import { ConversationsService, type ConvRow, type MsgRow } from '../inbox/conversations.service';
import { RoutingService } from '../routing/routing.service';
import { advance, initialState, type BotEffects, type BotInput, type BotOutput, type BotState } from './engine';
import { BotFlow, validateFlow } from './flow';

const BotInput = z.object({
  name: z.string().min(1).max(120),
  channels: z.array(z.enum(CHANNEL_KINDS as [string, ...string[]])).default([]),
  channelAccountIds: z.array(z.string().uuid()).default([]),
  flow: BotFlow.default({ start: null, nodes: [] }),
  handoffQueueId: z.string().uuid().nullish(),
});

type BotRow = { id: string; name: string; channels: string[]; channel_account_ids: string[]; flow: BotFlow; status: 'DRAFT' | 'LIVE' | 'OFF'; handoff_queue_id: string | null; created_at: string; updated_at: string };
type SessionRow = { id: string; chatbot_id: string; conversation_id: string; node_id: string | null; vars: Record<string, string>; status: 'ACTIVE' | 'DONE' | 'HANDED_OFF' };

const present = (b: BotRow) => ({
  id: b.id, name: b.name, channels: b.channels, channelAccountIds: b.channel_account_ids, flow: b.flow, status: b.status, handoffQueueId: b.handoff_queue_id,
  problems: validateFlow(b.flow), createdAt: toIso(b.created_at), updatedAt: toIso(b.updated_at),
});

const SESSION_STATE = (s: SessionRow): BotState => {
  const v = s.vars as Record<string, string> & { __w?: string; __r?: string; __a?: string };
  const { __w, __r, __a, ...vars } = v;
  return { nodeId: s.node_id, vars, waiting: (__w as BotState['waiting']) || null, retries: Number(__r ?? 0), aiTurns: Number(__a ?? 0), fresh: null };
};
const PACK = (st: BotState): Record<string, string> => ({ ...st.vars, __w: st.waiting ?? '', __r: String(st.retries), __a: String(st.aiTurns) });

const SETTABLE: Record<'conversation' | 'person', string[] | '*'> = { conversation: ['priority', 'language', 'subject'], person: '*' };

@Injectable()
export class ChatbotsService {
  private readonly log = new Logger(ChatbotsService.name);
  constructor(
    private readonly db: DbService,
    private readonly perms: PermissionService,
    private readonly send: ChannelSendService,
    private readonly accounts: ChannelAccountsService,
    private readonly convs: ConversationsService,
    private readonly routing: RoutingService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    @Optional() @Inject(ANSWER_BOT_PORT) private readonly answerBot?: AnswerBotPort,
    @Optional() private readonly gateway?: AiGateway,
  ) {}

  // ---- CRUD --------------------------------------------------------------------------------------------------------

  async list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<BotRow>(tx, sql`select * from chatbot order by name`)).map(present));
  }

  async get(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => present(await this.rowOf(tx, id)));
  }

  private async rowOf(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], id: string): Promise<BotRow> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('Chatbot not found');
    const r = await row<BotRow>(tx, sql`select * from chatbot where id = ${id}`);
    if (!r) throw notFound('Chatbot not found');
    return r;
  }

  async create(ctx: RequestContext, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.CHATBOTS_MANAGE);
    const i = BotInput.parse(raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      const b = await row<BotRow>(tx, sql`insert into chatbot (id, tenant_id, name, channels, channel_account_ids, flow, handoff_queue_id)
        values (${uuidv7()}, ${ctx.tenantId}, ${i.name}, ${JSON.stringify(i.channels)}::jsonb, ${JSON.stringify(i.channelAccountIds)}::jsonb, ${JSON.stringify(i.flow)}::jsonb, ${i.handoffQueueId ?? null}) returning *`);
      return present(b!);
    });
  }

  async update(ctx: RequestContext, id: string, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.CHATBOTS_MANAGE);
    const i = patchSchema(BotInput).extend({ status: z.enum(['DRAFT', 'LIVE', 'OFF']).optional() }).parse(raw) as Partial<z.infer<typeof BotInput>> & { status?: 'DRAFT' | 'LIVE' | 'OFF' };
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.rowOf(tx, id);
      const flow = i.flow ?? cur.flow;
      const status = i.status ?? cur.status;
      if (status === 'LIVE') {
        const problems = validateFlow(flow);
        if (problems.length) throw unprocessable('The flow has problems and cannot go live', problems.map((message) => ({ field: 'flow', message })));
      }
      const b = await row<BotRow>(tx, sql`update chatbot set name = ${i.name ?? cur.name}, channels = ${JSON.stringify(i.channels ?? cur.channels)}::jsonb,
          channel_account_ids = ${JSON.stringify(i.channelAccountIds ?? cur.channel_account_ids)}::jsonb, flow = ${JSON.stringify(flow)}::jsonb, status = ${status},
          handoff_queue_id = ${i.handoffQueueId === undefined ? cur.handoff_queue_id : i.handoffQueueId}, updated_at = now() where id = ${id} returning *`);
      return present(b!);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.perms.assertFlag(ctx, PermissionFlag.CHATBOTS_MANAGE);
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`delete from chatbot where id = ${id} returning id`);
      if (!r) throw notFound('Chatbot not found');
    });
  }

  /** Dry run for the builder: no sends, no writes. `inputs` are the contact's replies in order. */
  async simulate(ctx: RequestContext, id: string, body: { inputs?: string[] }) {
    const bot = await this.db.withTenantTx(ctx, (tx) => this.rowOf(tx, id));
    const eff: BotEffects = { scope: { contact: { name: 'Test Contact' } }, answer: async (q) => ({ answer: `(AI answer for: ${q})` }) };
    const inputs = body.inputs ?? [];
    let state = initialState(bot.flow, inputs[0] ?? null);
    const turns: { input: string | null; outputs: BotOutput[]; status: string }[] = [];
    let r = await advance(bot.flow, state, null, eff);
    turns.push({ input: null, outputs: r.outputs, status: r.status });
    for (const text of inputs) {
      if (r.status !== 'ACTIVE') break;
      state = r.state;
      r = await advance(bot.flow, state, { text }, eff);
      turns.push({ input: text, outputs: r.outputs, status: r.status });
    }
    return { turns, vars: r.state.vars, status: r.status };
  }

  // ---- runtime -----------------------------------------------------------------------------------------------------

  /** Called for every inbound message. Returns true when the bot has the conversation (the router must stay out). */
  async handleInbound(ctx: RequestContext, conv: ConvRow, msg: MsgRow, accountId: string): Promise<boolean> {
    if (conv.assignee_id || conv.handled_by === 'HUMAN') return false;
    const found = await this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<SessionRow>(tx, sql`select * from chatbot_session where conversation_id = ${conv.id}`);
      if (s) return { session: s, bot: s.status === 'ACTIVE' ? await row<BotRow>(tx, sql`select * from chatbot where id = ${s.chatbot_id} and status = 'LIVE'`) : undefined };
      const b = await row<BotRow>(tx, sql`select * from chatbot where status = 'LIVE' and (channels = '[]'::jsonb or channels ? ${conv.channel})
        and (channel_account_ids = '[]'::jsonb or channel_account_ids ? ${accountId}) order by (channel_account_ids <> '[]'::jsonb) desc, created_at limit 1`);
      if (!b) return null;
      const created = await row<SessionRow>(tx, sql`insert into chatbot_session (tenant_id, chatbot_id, conversation_id, node_id, vars) values (${ctx.tenantId}, ${b.id}, ${conv.id}, ${b.flow.start}, '{}'::jsonb) returning *`);
      await tx.execute(sql`update conversation set handled_by = 'BOT' where id = ${conv.id}`);
      return { session: created!, bot: b, fresh: true };
    });
    if (!found || !found.bot || found.session.status !== 'ACTIVE') return false;
    const fresh = (found as { fresh?: boolean }).fresh === true;
    const state = fresh ? initialState(found.bot.flow, msg.body) : SESSION_STATE(found.session);
    const input: BotInput = fresh ? null : { text: msg.body ?? undefined, replyId: (msg.interactive as { reply?: { id: string } } | null)?.reply?.id };
    await this.run(ctx, conv, found.bot, found.session, state, input);
    return true;
  }

  private effects(ctx: RequestContext, conv: ConvRow): BotEffects {
    return {
      scope: { conversation: { channel: conv.channel, language: conv.language }, contact: {} },
      answer: async (q) => this.answer(ctx, q, conv.language ?? undefined),
    };
  }

  private async answer(ctx: RequestContext, question: string, language?: string): Promise<{ answer: string; citations?: { title: string }[] } | null> {
    try {
      if (this.answerBot) return await this.answerBot.answer(ctx, question, { language });
      if (!this.gateway) return null;
      const r = await this.gateway.complete({ ctx, purpose: 'inbox.bot_answer', tier: 'fast', system: 'You answer customer questions briefly and politely. If you do not know, say you will connect them to a person.', messages: [{ role: 'user', content: question }] });
      return r.text.trim() ? { answer: r.text.trim() } : null;
    } catch (e) {
      this.log.warn(`AI answer failed: ${(e as Error).message}`);
      return null;
    }
  }

  private async personScope(ctx: RequestContext, conv: ConvRow): Promise<Record<string, unknown>> {
    if (!conv.person_id) return {};
    const p = await this.db.withTenantTx(ctx, (tx) => row<{ first: string | null; last: string | null; city: string | null }>(tx, sql`select name->>'firstName' as first, name->>'lastName' as last, city from person where id = ${conv.person_id}`));
    return p ? { firstName: p.first ?? '', lastName: p.last ?? '', name: [p.first, p.last].filter(Boolean).join(' '), city: p.city ?? '' } : {};
  }

  private async run(ctx: RequestContext, conv: ConvRow, bot: BotRow, session: SessionRow, state: BotState, input: BotInput): Promise<void> {
    const eff = this.effects(ctx, conv);
    (eff.scope as { contact: Record<string, unknown> }).contact = await this.personScope(ctx, conv);
    const res = await advance(bot.flow, state, input, eff);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update chatbot_session set node_id = ${res.state.nodeId}, vars = ${JSON.stringify(PACK(res.state))}::jsonb, status = ${res.status}, updated_at = now() where id = ${session.id}`));
    const bots = { type: 'BOT' as const };
    let handoff: Extract<BotOutput, { kind: 'handoff' }> | null = null;
    for (const o of res.outputs) {
      if (o.kind === 'text') await this.say(ctx, conv, { text: o.text }, bots);
      else if (o.kind === 'buttons') await this.sayButtons(ctx, conv, o.text, o.buttons, bots);
      else if (o.kind === 'end') {
        if (o.text) await this.say(ctx, conv, { text: o.text }, bots);
      } else if (o.kind === 'set_field') await this.setField(ctx, conv, o);
      else if (o.kind === 'handoff') handoff = o;
    }
    if (res.status === 'DONE') await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update conversation set handled_by = 'UNASSIGNED' where id = ${conv.id} and handled_by = 'BOT'`));
    if (handoff) await this.handoff(ctx, conv, bot, res.state, handoff);
  }

  private async say(ctx: RequestContext, conv: ConvRow, content: { text: string }, sender: { type: 'BOT' }): Promise<void> {
    const r = await this.send.send(systemContext(ctx.tenantId, { type: 'system', id: 'chatbot' }), { channel: conv.channel, purpose: 'service', conversationId: conv.id, text: content.text, sender });
    if (r.status !== 'SENT') this.log.warn(`bot message not sent: ${r.status === 'BLOCKED' ? r.detail : r.detail}`);
  }

  /** Native buttons where the channel supports them, otherwise a numbered list the engine can also parse. */
  private async sayButtons(ctx: RequestContext, conv: ConvRow, text: string, buttons: { id: string; title: string }[], sender: { type: 'BOT' }): Promise<void> {
    const caps = await this.capabilitiesFor(ctx, conv.channel, conv.channel_account_id);
    const sc = systemContext(ctx.tenantId, { type: 'system', id: 'chatbot' });
    if (caps?.interactive && buttons.length <= 3) {
      await this.send.send(sc, { channel: conv.channel, purpose: 'service', conversationId: conv.id, interactive: { type: 'buttons', body: text, buttons }, sender });
    } else if (caps?.interactive && conv.channel === 'WHATSAPP') {
      await this.send.send(sc, { channel: conv.channel, purpose: 'service', conversationId: conv.id, interactive: { type: 'list', body: text, buttonLabel: 'Choose', rows: buttons }, sender });
    } else {
      await this.say(ctx, conv, { text: `${text}\n${buttons.map((b, i) => `${i + 1}. ${b.title}`).join('\n')}` }, sender);
    }
  }

  private async capabilitiesFor(ctx: RequestContext, channel: ChannelKind, accountId: string | null) {
    const a = accountId ? await this.db.withTenantTx(ctx, (tx) => row<{ provider: string }>(tx, sql`select provider from channel_account where id = ${accountId}`)) : undefined;
    return a ? this.accounts.drivers.get(channel, a.provider)?.capabilities : undefined;
  }

  private async setField(ctx: RequestContext, conv: ConvRow, o: Extract<BotOutput, { kind: 'set_field' }>): Promise<void> {
    const allowed = SETTABLE[o.target];
    if (allowed !== '*' && !allowed.includes(o.field)) {
      this.log.warn(`bot tried to set disallowed field ${o.target}.${o.field}`);
      return;
    }
    const id = o.target === 'conversation' ? conv.id : conv.person_id;
    if (!id) return;
    const sc = systemContext(ctx.tenantId, { type: 'system', id: 'chatbot' });
    try {
      await this.db.withTenantTx(sc, (tx) => this.records.update(tx, sc, o.target, id, { [o.field]: o.value }));
    } catch (e) {
      this.log.warn(`bot set_field failed: ${(e as Error).message}`);
    }
  }

  /** Bot to human: tell the contact, leave an internal note with the collected context, and route to a queue. */
  private async handoff(ctx: RequestContext, conv: ConvRow, bot: BotRow, state: BotState, o: Extract<BotOutput, { kind: 'handoff' }>): Promise<void> {
    const sc = systemContext(ctx.tenantId, { type: 'system', id: 'chatbot' });
    if (o.text) await this.say(ctx, conv, { text: o.text }, { type: 'BOT' });
    const queueId = o.queueId ?? bot.handoff_queue_id ?? conv.queue_id;
    await this.db.withTenantTx(sc, async (tx) => {
      const recent = await rows<{ direction: string; body: string | null }>(tx, sql`select direction, body from chat_message where conversation_id = ${conv.id} and direction <> 'INTERNAL' order by created_at desc limit 10`);
      const collected = Object.entries(state.vars).map(([k, v]) => `${k}: ${v}`).join('\n') || '(nothing collected)';
      const transcript = recent.reverse().map((m) => `${m.direction === 'IN' ? 'Contact' : 'Bot'}: ${m.body ?? ''}`).join('\n');
      const fresh = await this.convs.rowOf(tx, conv.id);
      await this.convs.insertMessage(tx, sc, fresh, { direction: 'INTERNAL', senderType: 'BOT', kind: 'NOTE', status: 'RECEIVED', body: `Bot handoff${o.note ? `: ${o.note}` : ''}\n\nCollected:\n${collected}\n\nRecent transcript:\n${transcript}` });
      await tx.execute(sql`update conversation set handled_by = 'UNASSIGNED', assignee_id = null, queue_id = ${queueId}, queued_at = now(), updated_at = now() where id = ${conv.id}`);
      await this.outbox.emit(tx, sc, { type: 'conversation.handoff', object: 'conversation', recordId: conv.id, payload: { conversationId: conv.id, botId: bot.id, vars: state.vars, programmeId: conv.programme_id } });
    });
    await this.routing.route(sc, conv.id);
  }
}

void badRequest;
