import { Inject, Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { MetadataService } from '../../core/metadata/metadata.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import type { ActionHandler, TriggerDefinition } from '../workflows/engine/registry';
import { RunEngineService } from '../workflows/run-engine.service';
import { CampaignControlService } from './campaign-control.service';
import { RecordingsService } from './recordings.service';
import type { OpenTicketsPort, TicketBrief } from './ports';

const eq = (want: unknown, got: unknown): boolean => want === undefined || want === null || want === '' || want === got;

/** Workflow triggers for call events (payloads come from `CallsService.callPayload`). */
export const callTriggers: TriggerDefinition[] = [
  ['ext.call_ended', 'call.ended'], ['ext.call_missed', 'call.missed'], ['ext.call_dispositioned', 'call.dispositioned'],
].map(([type, eventType]) => ({
  type: type!,
  eventTypes: [eventType!],
  matches: (s, e) => e.type === eventType && eq(s.direction, e.payload.direction) && eq(s.campaign, e.payload.campaign) && eq(s.dispositionCode, e.payload.dispositionCode),
  buildPayload: (e) => ({ callId: e.recordId, ...e.payload }),
}));

const StartCampaign = z.object({ campaign: z.string().min(1), action: z.enum(['start', 'pause', 'resume', 'stop']).default('start'), programmeId: z.string().uuid().optional() });

/** Registers timeline types, workflow triggers and the "start dialler campaign" action; runs the hourly recording-retention purge. */
@Injectable()
export class TelephonyRegistrations implements OnModuleInit, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly engine: RunEngineService,
    private readonly campaigns: CampaignControlService,
    private readonly recordings: RecordingsService,
    private readonly db: DbService,
    private readonly workers: WorkerRegistry,
  ) {}

  onModuleInit(): void {
    for (const t of callTriggers) this.engine.triggers.register(t);
    this.engine.actions.register(this.startCampaignAction());
    for (const [name, label, icon] of [
      ['call.ended', 'Call ended', 'phone'], ['call.missed', 'Missed call', 'phone-missed'], ['call.dispositioned', 'Call outcome recorded', 'tag'], ['recording.played', 'Recording played', 'play'],
    ] as const) registerTimelineActivityType({ name, label, icon });
    this.workers.register({ name: 'w46-recording-retention', start: () => this.start(), stop: () => this.stop() });
  }

  private startCampaignAction(): ActionHandler {
    return {
      type: 'ext.start_dialler_campaign',
      settings: StartCampaign,
      run: async (raw, a) => {
        const s = StartCampaign.parse(raw);
        const ctx = systemContext(a.tenantId, { type: 'workflow', id: a.workflowId });
        return { kind: 'ok', output: await this.campaigns.control({ ...ctx, causation: a.state.causation }, s.campaign, s.action, s.programmeId) };
      },
    };
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.purgeAll(), 60 * 60 * 1000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async purgeAll(): Promise<void> {
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select distinct tenant_id as id from call_record where retention_until is not null and recording_ref is not null`);
    for (const t of tenants) await this.recordings.purgeExpired(t.id).catch(() => undefined);
  }

  onApplicationShutdown(): void {
    void this.stop();
  }
}

/** Fallback for the open-tickets lookup: reads the `ticket` object when it exists and links to a contact; otherwise nothing. */
@Injectable()
export class RecordsTicketLookup implements OpenTicketsPort {
  constructor(private readonly db: DbService, private readonly records: RecordsService, private readonly metadata: MetadataService) {}

  async openTickets(ctx: RequestContext, personId: string, limit: number): Promise<TicketBrief[]> {
    const idx = await this.metadata.index(ctx.tenantId);
    if (!idx.object('ticket')) return [];
    const linkField = ['contactId', 'personId'].find((f) => idx.field('ticket', f));
    if (!linkField) return [];
    const res = await this.db.withTenantTx(ctx, (tx) => this.records.list(tx, ctx, 'ticket', { filter: { [linkField]: { eq: personId } }, limit: 50, skipCount: true }));
    return res.data
      .filter((t) => !['SOLVED', 'CLOSED', 'solved', 'closed'].includes(String(t.status)))
      .slice(0, limit)
      .map((t) => ({ id: t.id, subject: String(t.subject ?? t.title ?? t.name ?? ''), status: String(t.status ?? '') }));
  }
}
