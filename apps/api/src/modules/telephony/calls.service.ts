import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { TimelineActivityService } from '../timeline/timeline.service';
import { CcHub } from './cc-hub';
import { ConnectionsService } from './connections.service';
import { carrierOf } from './carrier';
import { normalizeNumber } from './number';
import { CONSENT_PORT, MISSED_CALL_LEAD_PORT, type CallSummary, type ConsentPort, type MissedCallLeadPort } from './ports';
import type { AgentProviderEvent, CallProviderEvent, ProviderConnection, ProviderEvent, TelephonyProvider } from './provider';
import { RecordingsService } from './recordings.service';
import { findPersonByNumber, ScreenPopService, type PopCall } from './screen-pop.service';

export type CallRow = {
  id: string; programme_id: string | null; direction: string; status: string; from_number: string | null; to_number: string | null;
  started_at: string | null; answered_at: string | null; ended_at: string | null; duration_seconds: number | null; talk_seconds: number | null; wait_seconds: number | null;
  recording_ref: string | null; disposition_code: string | null; disposition_label: string | null; notes: string | null; campaign: string | null; queue: string | null; carrier: string | null; wrap_seconds: number | null; agent_id: string | null;
  external_call_id: string | null; provider: string | null; person_id: string | null; company_id: string | null; opportunity_id: string | null;
  lead_id: string | null; ticket_id: string | null; legal_hold: boolean; retention_until: string | null; callback_at: string | null;
};

/** Hook for the dispositions module: applies a disposition the platform reported. Set at module init (avoids a cycle). */
export type DispositionEventHandler = (tx: Tx, ctx: RequestContext, call: CallRow, ev: CallProviderEvent) => Promise<void>;

const RANK: Record<string, number> = { RINGING: 0, ANSWERED: 1, ENDED: 2, MISSED: 2 };
const secs = (a: Date, b: Date): number => Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000));
const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

@Injectable()
export class CallsService {
  private readonly log = new Logger(CallsService.name);
  dispositionHandler?: DispositionEventHandler;

  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly timeline: TimelineActivityService,
    private readonly connections: ConnectionsService,
    private readonly screenPop: ScreenPopService,
    private readonly recordings: RecordingsService,
    private readonly hub: CcHub,
    private readonly permissions: PermissionService,
    @Optional() @Inject(CONSENT_PORT) private readonly consent?: ConsentPort,
    @Optional() @Inject(MISSED_CALL_LEAD_PORT) private readonly missedLead?: MissedCallLeadPort,
  ) {}

  private sys(tenantId: string): RequestContext {
    return systemContext(tenantId, { type: 'system', id: 'telephony' });
  }

  // ---- inbound events ---------------------------------------------------------------------------------------------

  /** Applies provider events. Idempotent per `(provider, eventId)`; a failing event rolls back alone and is reported. */
  async ingest(tenantId: string, connectionId: string, events: ProviderEvent[]): Promise<{ processed: number; duplicates: number; failed: number }> {
    const c = await this.connections.load(tenantId, connectionId);
    if (!c) throw notFound('Connection not found');
    const out = { processed: 0, duplicates: 0, failed: 0 };
    for (const ev of events) {
      try {
        const enriched = await this.enrich(c.conn, c.provider, ev);
        const after: (() => Promise<void>)[] = [];
        const status = await this.db.withTenantTx(this.sys(tenantId), async (tx) => {
          const fresh = await row(tx, sql`insert into telephony_event (tenant_id, connection_id, provider, event_id, name, payload)
            values (${tenantId}, ${connectionId}, ${c.conn.provider}, ${ev.eventId}, ${ev.kind}, ${JSON.stringify(enriched)}::jsonb) on conflict do nothing returning id`);
          if (!fresh) return 'duplicate' as const;
          if (enriched.kind === 'agent.state') await this.handleAgent(tx, tenantId, c.conn, enriched, after);
          else await this.handleCall(tx, tenantId, c.conn, enriched, after);
          return 'ok' as const;
        });
        if (status === 'duplicate') out.duplicates++;
        else {
          out.processed++;
          for (const a of after) await a().catch((e: Error) => this.log.warn(`post-commit step failed: ${e.message}`));
        }
      } catch (e) {
        out.failed++;
        this.log.error(`event ${ev.eventId} (${ev.kind}) failed: ${(e as Error).message}`);
      }
    }
    return out;
  }

  /** The person id Kasuwa sent on dial and the platform echoed back; ignored unless it names a live person of this tenant. */
  private async echoedPerson(tx: Tx, ev: CallProviderEvent): Promise<{ id: string; companyId: string | null } | null> {
    if (!ev.personId || !/^[0-9a-f-]{36}$/i.test(ev.personId)) return null;
    const p = await row<{ id: string; company_id: string | null }>(tx, sql`select id, company_id from person where id = ${ev.personId} and deleted_at is null`);
    return p ? { id: p.id, companyId: p.company_id } : null;
  }

  private refColumn(ev: CallProviderEvent): Record<string, string> | null {
    const r = ev.externalRef;
    if (!r || !/^[0-9a-f-]{36}$/i.test(r.id)) return null;
    const key = ({ ticket: 'ticketId', lead: 'leadId', opportunity: 'opportunityId' } as Record<string, string>)[r.type];
    return key ? { [key]: r.id } : null;
  }

  /** The platform may announce a call without its numbers; ask for them (bounded, best effort). */
  private async enrich(conn: ProviderConnection, provider: TelephonyProvider, ev: ProviderEvent): Promise<ProviderEvent> {
    if (ev.kind === 'agent.state' || ev.kind === 'call.ended' || ev.kind === 'call.dispositioned') return ev;
    if (ev.direction && (ev.from || ev.to) || !provider.callDetail) return ev;
    const d = await withTimeout(provider.callDetail(conn, ev.externalCallId).catch(() => null), 1000);
    return d ? { ...ev, direction: ev.direction ?? d.direction, from: ev.from ?? d.from, to: ev.to ?? d.to } : ev;
  }

  private async handleAgent(tx: Tx, tenantId: string, conn: ProviderConnection, ev: AgentProviderEvent, after: (() => Promise<void>)[]): Promise<void> {
    const prev = await row<{ state: string; member_id: string | null; since: string }>(tx, sql`select state, member_id, since from telephony_agent where provider = ${conn.provider} and external_agent_id = ${ev.externalAgentId}`);
    if (prev && new Date(prev.since) > new Date(ev.at)) return; // out-of-order: a newer state is already stored
    const r = await row<{ member_id: string | null }>(tx, sql`insert into telephony_agent (tenant_id, provider, external_agent_id, state, call_external_id, campaign, since)
      values (${tenantId}, ${conn.provider}, ${ev.externalAgentId}, ${ev.state}, ${ev.callExternalId ?? null}, ${ev.campaign ?? null}, ${ev.at})
      on conflict (tenant_id, provider, external_agent_id) do update set state = excluded.state, call_external_id = excluded.call_external_id, campaign = excluded.campaign, since = excluded.since
      returning member_id`);
    const payload = { externalAgentId: ev.externalAgentId, memberId: r?.member_id ?? null, state: ev.state, previousState: prev?.state ?? null, campaign: ev.campaign ?? null, callExternalId: ev.callExternalId ?? null, at: ev.at, programmeId: null };
    await this.outbox.emit(tx, this.sys(tenantId), { type: 'agent.state_changed', payload });
    after.push(() => this.hub.publish(tenantId, { type: 'agent.state', memberId: null, data: payload }));
  }

  private async handleCall(tx: Tx, tenantId: string, conn: ProviderConnection, ev: CallProviderEvent, after: (() => Promise<void>)[]): Promise<void> {
    const ctx = this.sys(tenantId);
    const programmeId = (await row<{ programme_id: string | null }>(tx, sql`select programme_id from telephony_connection where id = ${conn.connectionId}`))?.programme_id ?? null;
    let call = await row<CallRow>(tx, sql`select * from call_record where provider = ${conn.provider} and external_call_id = ${ev.externalCallId} and deleted_at is null`);
    const agent = ev.externalAgentId
      ? await row<{ member_id: string | null }>(tx, sql`select member_id from telephony_agent where provider = ${conn.provider} and external_agent_id = ${ev.externalAgentId}`)
      : undefined;
    const from = normalizeNumber(ev.from) ?? ev.from ?? null;
    const to = normalizeNumber(ev.to) ?? ev.to ?? null;

    if (!call) {
      const direction = ev.direction ?? 'INBOUND';
      const contactNumber = direction === 'INBOUND' ? from : to;
      const echoed = await this.echoedPerson(tx, ev);
      const person = echoed ?? (contactNumber ? await findPersonByNumber(tx, tenantId, contactNumber) : null);
      const refCol = this.refColumn(ev);
      const created = await this.records.create(tx, ctx, 'call', {
        direction, status: 'RINGING', fromNumber: from, toNumber: to, startedAt: ev.at, campaign: ev.campaign ?? null, agentId: agent?.member_id ?? null,
        externalCallId: ev.externalCallId, provider: conn.provider, personId: person?.id ?? null, companyId: person?.companyId ?? null, programmeId,
        ...(refCol ?? {}),
      });
      call = (await row<CallRow>(tx, sql`select * from call_record where id = ${created.id}`))!;
      await this.outbox.emit(tx, ctx, { type: 'call.ringing', object: 'call', recordId: call.id, payload: this.callPayload(call) });
    }

    const patch: Record<string, unknown> = {};
    // Fill in what the first event did not know.
    if (!call.from_number && from) patch.fromNumber = from;
    if (!call.to_number && to) patch.toNumber = to;
    if (!call.campaign && ev.campaign) patch.campaign = ev.campaign;
    if (agent?.member_id && call.agent_id !== agent.member_id) patch.agentId = agent.member_id;
    if (!call.person_id && ev.personId) {
      const echoed = await this.echoedPerson(tx, ev);
      if (echoed) Object.assign(patch, { personId: echoed.id, companyId: call.company_id ?? echoed.companyId });
    }
    if (!call.person_id && !patch.personId && (patch.fromNumber || patch.toNumber)) {
      const n = call.direction === 'INBOUND' ? (patch.fromNumber ?? call.from_number) : (patch.toNumber ?? call.to_number);
      const person = n ? await findPersonByNumber(tx, tenantId, n as string) : null;
      if (person) Object.assign(patch, { personId: person.id, companyId: call.company_id ?? person.companyId });
    }

    const at = new Date(ev.at);
    let emit: string | null = null;
    if (ev.kind === 'call.answered' && RANK[call.status]! < RANK.ANSWERED!) {
      patch.status = 'ANSWERED';
      patch.answeredAt = ev.at;
      if (call.started_at) patch.waitSeconds = secs(new Date(call.started_at), at);
      emit = 'call.answered';
    } else if (ev.kind === 'call.ended') {
      const alreadyEnded = RANK[call.status]! >= RANK.ENDED!;
      if (ev.recordingRef) {
        patch.recordingRef = ev.recordingRef;
        patch.retentionUntil = await this.recordings.retentionUntil(tx, call.programme_id, call.ended_at ? new Date(call.ended_at) : at);
      }
      if (!alreadyEnded) {
        const answered = call.answered_at ? new Date(call.answered_at) : null;
        patch.status = answered || call.direction === 'OUTBOUND' ? 'ENDED' : 'MISSED';
        patch.endedAt = ev.at;
        const start = call.started_at ? new Date(call.started_at) : answered ?? at;
        patch.durationSeconds = ev.durationSeconds ?? secs(start, at);
        patch.talkSeconds = answered ? secs(answered, at) : 0;
        emit = patch.status === 'MISSED' ? 'call.missed' : 'call.ended';
      }
    }
    if (Object.keys(patch).length) await this.records.update(tx, ctx, 'call', call.id, patch);
    await this.fillHandling(tx, call, ev, at);
    const updated = (await row<CallRow>(tx, sql`select * from call_record where id = ${call.id}`))!;

    if (ev.kind === 'call.dispositioned') {
      if (this.dispositionHandler) await this.dispositionHandler(tx, ctx, updated, ev);
      else if (ev.dispositionCode) await this.records.update(tx, ctx, 'call', call.id, { dispositionCode: ev.dispositionCode, notes: ev.notes ?? call.notes });
    }

    if (emit) {
      await this.outbox.emit(tx, ctx, { type: emit, object: 'call', recordId: call.id, payload: this.callPayload(updated) });
      if (emit !== 'call.answered') await this.timelineFor(tx, ctx, updated, emit);
    }
    if (emit === 'call.missed' && this.missedLead) {
      const n = updated.from_number;
      if (n) after.push(async () => { await this.missedLead!.captureMissedCall(ctx, { number: n, callId: updated.id }); });
    }
    const memberId = updated.agent_id;
    if (memberId && (emit === 'call.answered' || (ev.kind === 'call.ringing' && updated.direction === 'INBOUND'))) {
      const popCall: PopCall = { id: updated.id, external_call_id: updated.external_call_id, direction: updated.direction, from_number: updated.from_number, to_number: updated.to_number, programme_id: updated.programme_id, campaign: updated.campaign, person_id: updated.person_id };
      after.push(async () => { await this.screenPop.push(tenantId, memberId, popCall); });
    }
    if (emit) after.push(() => this.hub.publish(tenantId, { type: 'call.updated', memberId: null, programmeId: updated.programme_id, data: { callId: updated.id, status: updated.status } }));
  }

  /** Queue, carrier and wrap time: the platform's value when it sends one, otherwise derived. Set once, never overwritten. */
  private async fillHandling(tx: Tx, call: CallRow, ev: CallProviderEvent, at: Date): Promise<void> {
    const queue = call.queue ?? ev.queue ?? ev.campaign ?? call.campaign ?? null;
    const contact = call.direction === 'INBOUND' ? (normalizeNumber(ev.from) ?? call.from_number) : (normalizeNumber(ev.to) ?? call.to_number);
    const carrier = call.carrier ?? ev.carrier ?? carrierOf(contact);
    // Without a reported figure, wrap runs from hang-up to the disposition.
    const derivedWrap = ev.kind === 'call.dispositioned' && call.ended_at ? Math.max(0, secs(new Date(call.ended_at), at)) : null;
    const wrap = call.wrap_seconds ?? ev.wrapSeconds ?? derivedWrap;
    if (queue === call.queue && carrier === call.carrier && wrap === call.wrap_seconds) return;
    await tx.execute(sql`update call_record set queue = ${queue}, carrier = ${carrier}, wrap_seconds = ${wrap} where id = ${call.id}`);
  }

  callPayload(c: CallRow): Record<string, unknown> {
    return {
      callId: c.id, direction: c.direction, status: c.status, from: c.from_number, to: c.to_number, campaign: c.campaign, agentId: c.agent_id, personId: c.person_id,
      companyId: c.company_id, opportunityId: c.opportunity_id, leadId: c.lead_id, ticketId: c.ticket_id, durationSeconds: c.duration_seconds, talkSeconds: c.talk_seconds,
      dispositionCode: c.disposition_code, programmeId: c.programme_id,
    };
  }

  /** One timeline entry per linked record, plus the call's own. */
  async timelineFor(tx: Tx, ctx: RequestContext, c: CallRow, name: string, extra: Record<string, unknown> = {}): Promise<void> {
    const targets: { object: string; id: string }[] = [{ object: 'call', id: c.id }];
    if (c.person_id) targets.push({ object: 'person', id: c.person_id });
    if (c.company_id) targets.push({ object: 'company', id: c.company_id });
    if (c.opportunity_id) targets.push({ object: 'opportunity', id: c.opportunity_id });
    if (c.lead_id) targets.push({ object: 'lead', id: c.lead_id });
    if (c.ticket_id) targets.push({ object: 'ticket', id: c.ticket_id });
    for (const target of targets) {
      await this.timeline.recordInTx(tx, ctx, {
        name, target, programmeId: c.programme_id, linked: target.object === 'call' ? undefined : { object: 'call', id: c.id, name: (c.direction === 'INBOUND' ? c.from_number : c.to_number) ?? undefined },
        properties: { callId: c.id, direction: c.direction, status: c.status, durationSeconds: c.duration_seconds, dispositionCode: c.disposition_code, ...extra },
      });
    }
  }

  // ---- outbound actions -------------------------------------------------------------------------------------------

  async clickToCall(ctx: RequestContext, input: { to: string; personId?: string; leadId?: string; ticketId?: string; opportunityId?: string; companyId?: string; campaign?: string; programmeId?: string }) {
    await this.permissions.assertObject(ctx, 'call', 'create');
    const to = normalizeNumber(input.to);
    if (!to) throw badRequest('That is not a valid phone number');
    const c = await this.connections.resolve(ctx.tenantId, input.programmeId);
    if (!c) throw unprocessable('No telephony connection is configured');
    if (c.conn.config.enforceConsent === true) {
      if (!this.consent) throw unprocessable('Consent check is required but the consent service is not configured');
      const verdict = await this.consent.canContact(ctx, { personId: input.personId, number: to, channel: 'voice', purpose: 'service' });
      if (!verdict.allowed) throw unprocessable(`This number cannot be called: ${verdict.reason ?? 'consent'}`);
    }
    const agent = ctx.memberId ? await this.db.withTenantTx(ctx, (tx) => row<{ external_agent_id: string }>(tx, sql`select external_agent_id from telephony_agent where provider = ${c.conn.provider} and member_id = ${ctx.memberId}`)) : undefined;
    // Known before dialling, so the platform can echo it on every event for this call.
    const knownPersonId = input.personId ?? (await this.db.withTenantTx(ctx, (tx) => findPersonByNumber(tx, ctx.tenantId, to)))?.id;
    const ref = input.ticketId ? { type: 'ticket', id: input.ticketId } : input.opportunityId ? { type: 'opportunity', id: input.opportunityId } : input.leadId ? { type: 'lead', id: input.leadId } : undefined;
    const callerId = typeof c.conn.config.callerId === 'string' && c.conn.config.callerId ? c.conn.config.callerId : undefined;
    const placed = await c.provider.clickToCall(c.conn, { to, campaign: input.campaign, externalAgentId: agent?.external_agent_id, callerId, personId: knownPersonId, externalRef: ref });
    const call = await this.db.withTenantTx(ctx, async (tx) => {
      const person = !input.personId ? await findPersonByNumber(tx, ctx.tenantId, to) : null;
      const personId = input.personId ?? person?.id ?? null;
      const companyId = input.companyId ?? (personId ? (await row<{ company_id: string | null }>(tx, sql`select company_id from person where id = ${personId}`))?.company_id : null) ?? null;
      const rec = await this.records.create(tx, ctx, 'call', {
        direction: 'OUTBOUND', status: 'RINGING', toNumber: to, startedAt: new Date().toISOString(), campaign: input.campaign ?? null, agentId: ctx.memberId,
        externalCallId: placed.externalCallId, provider: c.conn.provider, personId, companyId, opportunityId: input.opportunityId ?? null,
        leadId: input.leadId ?? null, ticketId: input.ticketId ?? null, programmeId: input.programmeId ?? c.conn.config.programmeId ?? null,
      });
      return rec;
    });
    return { callId: call.id, externalCallId: placed.externalCallId, status: placed.status };
  }

  async hangup(ctx: RequestContext, callId: string): Promise<void> {
    await this.permissions.assertObject(ctx, 'call', 'update');
    const call = await this.db.withTenantTx(ctx, (tx) => row<CallRow>(tx, sql`select * from call_record where id = ${callId} and deleted_at is null`));
    if (!call?.external_call_id) throw notFound('Call not found');
    const c = await this.connections.resolve(ctx.tenantId, call.programme_id);
    if (!c) throw unprocessable('No telephony connection is configured');
    await c.provider.hangup(c.conn, call.external_call_id);
  }

  // ---- reads ------------------------------------------------------------------------------------------------------

  async get(ctx: RequestContext, id: string): Promise<CallRow> {
    await this.permissions.assertObject(ctx, 'call', 'read');
    const r = await this.db.withTenantTx(ctx, (tx) => row<CallRow>(tx, sql`select * from call_record where id = ${id} and deleted_at is null`));
    if (!r) throw notFound('Call not found');
    return r;
  }

  /** Call history for a record (`person`, `company`, `opportunity`, `lead`, `ticket`), newest first. */
  async history(ctx: RequestContext, object: string, id: string, limit = 25): Promise<CallSummary[]> {
    const col = ({ person: 'person_id', company: 'company_id', opportunity: 'opportunity_id', lead: 'lead_id', ticket: 'ticket_id', call: 'id' } as Record<string, string>)[object];
    if (!col) throw badRequest(`Calls cannot be linked to "${object}"`);
    await this.permissions.assertObject(ctx, 'call', 'read');
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<CallRow>(tx, sql`select * from call_record where ${sql.identifier(col)} = ${id} and deleted_at is null
      order by coalesce(started_at, created_at) desc limit ${Math.min(Math.max(limit, 1), 100)}`));
    return rs.map((r) => ({
      id: r.id, direction: r.direction, status: r.status, fromNumber: r.from_number, toNumber: r.to_number, startedAt: r.started_at ? toIso(r.started_at) : null,
      durationSeconds: r.duration_seconds, dispositionCode: r.disposition_code, agentId: r.agent_id, hasRecording: !!r.recording_ref,
    }));
  }

  async popFor(ctx: RequestContext, callId: string) {
    const c = await this.get(ctx, callId);
    return this.screenPop.build(ctx.tenantId, { id: c.id, external_call_id: c.external_call_id, direction: c.direction, from_number: c.from_number, to_number: c.to_number, programme_id: c.programme_id, campaign: c.campaign, person_id: c.person_id });
  }

  async agents(ctx: RequestContext) {
    this.permissions.assertFlag(ctx, 'TELEPHONY_ADMIN');
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select external_agent_id as "externalAgentId", provider, member_id as "memberId", state, campaign, since from telephony_agent order by external_agent_id`));
  }

  async mapAgent(ctx: RequestContext, provider: string, externalAgentId: string, memberId: string | null) {
    this.permissions.assertFlag(ctx, 'TELEPHONY_ADMIN');
    await this.db.withTenantTx(ctx, async (tx) => {
      if (memberId && !(await row(tx, sql`select 1 from tenant_member where id = ${memberId}`))) throw notFound('Member not found');
      await tx.execute(sql`insert into telephony_agent (tenant_id, provider, external_agent_id, member_id, since) values (${ctx.tenantId}, ${provider}, ${externalAgentId}, ${memberId}, to_timestamp(0))
        on conflict (tenant_id, provider, external_agent_id) do update set member_id = excluded.member_id`);
    });
    return { provider, externalAgentId, memberId };
  }
}
