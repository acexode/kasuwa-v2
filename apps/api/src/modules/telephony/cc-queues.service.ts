import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';

/** Voice queues (the Queues list) and the caller journey (main menu and its keys), one config row per workspace. */

const uuid = z.string().uuid();
const KeyChar = z.string().regex(/^[0-9*#]$/);
const Message = z.object({
  mode: z.enum(['RECORDING', 'TEXT']).default('TEXT'),
  text: z.string().max(2000).default(''),
  // An uploaded audio file (stored through the files API). `uploadedAt` is stamped by the server when the file is first attached.
  recording: z.object({ name: z.string().min(1).max(200), seconds: z.number().int().min(0).nullish(), uploadedAt: z.string().nullish(), fileId: uuid.nullish() }).nullish(),
});
const LeafKey = z.object({
  key: KeyChar, name: z.string().min(1).max(80), action: z.enum(['QUEUE', 'MESSAGE', 'VOICEMAIL']),
  queueId: uuid.nullish(), message: Message.optional(), thenQueue: z.boolean().default(false),
});
const MenuKey = z.object({
  key: KeyChar, name: z.string().min(1).max(80), action: z.enum(['QUEUE', 'MESSAGE', 'MENU', 'VOICEMAIL']),
  queueId: uuid.nullish(), message: Message.optional(), thenQueue: z.boolean().default(false),
  submenu: z.object({ name: z.string().min(1).max(80), keys: z.array(LeafKey).max(12) }).nullish(),
});
export const IvrConfig = z.object({
  number: z.string().max(40).nullish(),
  lineName: z.string().max(80).default('Main line'),
  hours: z.object({ open: z.string().regex(/^\d\d:\d\d$/), close: z.string().regex(/^\d\d:\d\d$/), days: z.enum(['EVERY_DAY', 'WEEKDAYS']), zone: z.string().max(10) })
    .default({ open: '07:00', close: '22:00', days: 'EVERY_DAY', zone: 'WAT' }),
  greeting: z.object({ languages: z.array(z.string().max(40)).max(6).default(['English']), text: z.string().max(2000).default('') }).default({ languages: ['English'], text: '' }),
  keys: z.array(MenuKey).max(12).default([]),
  noKey: z.object({ afterSeconds: z.number().int().min(1).max(60), times: z.number().int().min(1).max(5), then: z.enum(['ANY_AGENT', 'VOICEMAIL', 'HANGUP']) }).default({ afterSeconds: 8, times: 2, then: 'ANY_AGENT' }),
  hold: z.object({ announceEverySeconds: z.number().int().min(10).max(600), message: z.string().max(1000).default('') }).default({ announceEverySeconds: 60, message: '' }),
  voicemail: z.object({ destination: z.string().max(80) }).default({ destination: 'Inbox' }),
});
export type IvrConfigT = z.infer<typeof IvrConfig>;

export const emptyIvr = (): IvrConfigT => IvrConfig.parse({});

type QueueRow = {
  id: string; name: string; required_skills: string[]; routing_strategy: string; callback_after_seconds: number | null; voicemail_after_seconds: number | null;
  sl_target_pct: number; sl_target_seconds: number; menu_key: string | null; members: string; free: string; signed_in: string; waiting: string; oldest_at: string | null; inbound: string; in_target: string;
};

@Injectable()
export class CcQueuesService {
  constructor(private readonly db: DbService, private readonly perms: PermissionService) {}

  async getIvr(ctx: RequestContext): Promise<{ config: IvrConfigT; updatedAt: string | null; updatedBy: string | null }> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ config: unknown; updated_at: string; updated_by_name: string | null }>(tx, sql`select config, updated_at, updated_by_name from ivr_config`));
    if (!r) return { config: emptyIvr(), updatedAt: null, updatedBy: null };
    return { config: IvrConfig.parse(r.config), updatedAt: toIso(r.updated_at), updatedBy: r.updated_by_name };
  }

  async putIvr(ctx: RequestContext, raw: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.ROUTING_MANAGE);
    const config = IvrConfig.parse(raw);
    await this.db.withTenantTx(ctx, async (tx) => { await this.attachRecordings(tx, config); });
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into ivr_config (tenant_id, config, updated_at, updated_by_name)
      values (${ctx.tenantId}, ${JSON.stringify(config)}::jsonb, now(), ${ctx.userName ?? null})
      on conflict (tenant_id) do update set config = excluded.config, updated_at = now(), updated_by_name = excluded.updated_by_name`));
    return this.getIvr(ctx);
  }

  /** Every recording must point at an audio file of this workspace; the first time a file is attached it is dated. */
  private async attachRecordings(tx: Tx, config: IvrConfigT): Promise<void> {
    const messages: { recording?: { name: string; seconds?: number | null; uploadedAt?: string | null; fileId?: string | null } | null }[] = [];
    for (const k of config.keys) {
      if (k.message) messages.push(k.message);
      for (const c of k.submenu?.keys ?? []) if (c.message) messages.push(c.message);
    }
    for (const m of messages) {
      const rec = m.recording;
      if (!rec?.fileId) continue;
      const f = await row<{ name: string; mime_type: string }>(tx, sql`select name, mime_type from stored_file where id = ${rec.fileId} and deleted_at is null`);
      if (!f) throw badRequest('That recording file was not found. Upload it again.', [{ field: 'recording.fileId', message: 'not_found' }]);
      if (!f.mime_type.toLowerCase().startsWith('audio/')) throw badRequest('Recordings must be audio files (MP3, WAV, OGG or M4A).', [{ field: 'recording.fileId', message: 'not_audio' }]);
      rec.uploadedAt = rec.uploadedAt ?? new Date().toISOString();
    }
  }

  /**
   * Per queue: who is assigned and free, who waits and for how long, and today's service level. "Free" is a signed-in agent the
   * dialler does not report as on a call, dialling or wrapping up.
   */
  async overview(ctx: RequestContext) {
    const { config } = await this.getIvr(ctx);
    const qs = await this.db.withTenantTx(ctx, (tx) => rows<QueueRow>(tx, sql`
      select q.id, q.name, q.required_skills, q.routing_strategy, q.callback_after_seconds, q.voicemail_after_seconds, q.sl_target_pct, q.sl_target_seconds, q.menu_key,
        (select count(*) from routing_queue_member m where m.queue_id = q.id) as members,
        (select count(*) from routing_queue_member m left join agent_routing_profile p on p.member_id = m.member_id where m.queue_id = q.id and p.presence = 'ONLINE') as signed_in,
        (select count(*) from routing_queue_member m left join agent_routing_profile p on p.member_id = m.member_id
           where m.queue_id = q.id and p.presence = 'ONLINE'
             and not exists (select 1 from telephony_agent a where a.member_id = m.member_id and a.state in ('ON_CALL', 'DIALING', 'WRAP_UP'))) as free,
        (select count(*) from conversation c where c.queue_id = q.id and c.status = 'OPEN' and c.assignee_id is null and c.deleted_at is null) as waiting,
        (select min(coalesce(c.queued_at, c.created_at)) from conversation c where c.queue_id = q.id and c.status = 'OPEN' and c.assignee_id is null and c.deleted_at is null) as oldest_at,
        (select count(*) from call_record r where r.campaign = q.name and r.direction = 'INBOUND' and r.deleted_at is null
           and r.started_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos') as inbound,
        (select count(*) from call_record r where r.campaign = q.name and r.direction = 'INBOUND' and r.deleted_at is null and r.answered_at is not null and r.wait_seconds <= q.sl_target_seconds
           and r.started_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos') as in_target
      from routing_queue q order by case when q.menu_key = '0' then 'z' else q.menu_key end nulls last, q.name`));
    const assigned = await this.db.withTenantTx(ctx, (tx) => row<{ n: string }>(tx, sql`select count(distinct member_id) as n from routing_queue_member`));
    const now = Date.now();
    return {
      line: { name: config.lineName, number: config.number ?? null },
      assignedAgents: Number(assigned?.n ?? 0),
      queues: qs.map((q) => {
        const inbound = Number(q.inbound);
        return {
          id: q.id, name: q.name, skills: q.required_skills, routingStrategy: q.routing_strategy, menuKey: q.menu_key,
          agents: Number(q.members), signedIn: Number(q.signed_in), free: Number(q.free), waiting: Number(q.waiting),
          oldestWaitSeconds: q.oldest_at ? Math.max(0, Math.round((now - new Date(q.oldest_at).getTime()) / 1000)) : 0,
          serviceLevelPct: inbound ? Math.round((Number(q.in_target) / inbound) * 100) : null,
          slTargetPct: q.sl_target_pct, slTargetSeconds: q.sl_target_seconds,
          callbackAfterSeconds: q.callback_after_seconds, voicemailAfterSeconds: q.voicemail_after_seconds,
          keyLabel: keyLabelFor(config, q),
        };
      }),
    };
  }
}

/** Pure: where in the main menu callers reach this queue ("Key 1 · Billing and recharge", "Key 2 → 1"). Null when the menu does not lead here. */
export function keyLabelFor(cfg: IvrConfigT, q: { id: string; menu_key: string | null }): { key: string; sub: string | null; via: string | null } | null {
  for (const k of cfg.keys) {
    if (k.action === 'QUEUE' && k.queueId === q.id) return { key: k.key, sub: k.name, via: null };
    for (const c of k.submenu?.keys ?? []) if (c.action === 'QUEUE' && c.queueId === q.id) return { key: k.key, sub: null, via: c.key };
  }
  return q.menu_key ? { key: q.menu_key, sub: null, via: null } : null;
}
