import { Injectable, Logger, Module, OnApplicationShutdown, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { registerStandardObject } from '../../core/metadata/standard-objects';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { RedisService } from '../../core/redis/redis.module';
import { S2CommonModule } from '../common/s2-common.module';
import { S4Module } from '../common/s4.module';
import { CallCentreBoardService } from './call-centre-board.service';
import { GamificationController } from './gamification.controller';
import { BadgeRuleSchema, METRICS } from './gamification.logic';
import { GamificationService } from './gamification.service';
import { QUEUE_JOB_DEFAULTS } from '../../core/queue-defaults';

registerStandardObject({
  apiName: 'badge', labelSingular: 'Badge', labelPlural: 'Badges', icon: 'award', tableName: 'badge', labelIdentifierField: 'name', programmeScoped: true,
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    { apiName: 'icon', label: 'Icon', type: 'TEXT' },
    { apiName: 'rule', label: 'Rule', type: 'RAW_JSON', description: 'Metric, threshold and window, e.g. {"metric":"won_count","threshold":5,"window":"month"}.' },
    { apiName: 'isActive', label: 'Active', type: 'BOOLEAN', isNullable: false, defaultValue: true },
  ],
});

registerStandardObject({
  apiName: 'contest', labelSingular: 'Contest', labelPlural: 'Contests', icon: 'trophy', tableName: 'contest', labelIdentifierField: 'name', programmeScoped: true,
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    { apiName: 'metric', label: 'Metric', type: 'SELECT', isNullable: false, defaultValue: 'won_amount', options: METRICS.map((m, i) => ({ value: m, label: m.replace(/_/g, ' '), position: i })) },
    { apiName: 'startsAt', label: 'Starts', type: 'DATE_TIME' },
    { apiName: 'endsAt', label: 'Ends', type: 'DATE_TIME' },
    {
      apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'DRAFT',
      options: [{ value: 'DRAFT', label: 'Draft', position: 0 }, { value: 'ACTIVE', label: 'Active', position: 1 }, { value: 'FINISHED', label: 'Finished', position: 2 }],
    },
    { apiName: 'winners', label: 'Final standings', type: 'RAW_JSON' },
  ],
});

const reject = (field: string, message: string) => new UnprocessableEntityException({ message, errors: [{ field, message }] });

/** Validates badge rules and keeps contest lifecycle and results out of direct record writes. */
@Injectable()
export class GamificationHooks implements OnModuleInit {
  constructor(private readonly hooks: RecordWriteHookRegistry) {}

  onModuleInit(): void {
    this.hooks.register({
      id: 'w47.badge.rule', objects: ['badge'], ops: ['create', 'update'],
      run: ({ patch, op }) => {
        if (op === 'create' || 'rule' in patch) {
          const r = BadgeRuleSchema.safeParse(patch.rule);
          if (!r.success) throw reject('rule', `Invalid badge rule: ${r.error.issues[0]?.message ?? 'check the metric and threshold'}`);
        }
      },
    });
    this.hooks.register({
      id: 'w47.contest.lifecycle', objects: ['contest'], ops: ['create', 'update'],
      run: ({ patch, before, op }) => {
        if (op === 'create') { patch.status = 'DRAFT'; delete patch.winners; return; }
        if ('winners' in patch) throw reject('winners', 'Results are set when a contest finishes');
        if ('status' in patch && patch.status !== before?.status) throw reject('status', 'Use the start action; contests finish automatically');
        const s = (patch.startsAt ?? before?.startsAt) as string | undefined;
        const e = (patch.endsAt ?? before?.endsAt) as string | undefined;
        if (s && e && new Date(e) <= new Date(s)) throw reject('endsAt', 'A contest must end after it starts');
      },
    });
  }
}

/** Nightly: award badges and close ended contests, per active tenant. */
@Injectable()
export class GamificationSchedules implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('GamificationSchedules');
  private queue?: Queue;
  private worker?: Worker;

  constructor(private readonly workers: WorkerRegistry, private readonly redis: RedisService, private readonly db: DbService, private readonly svc: GamificationService) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w47-gamification', start: () => this.start(), stop: () => this.stop() });
  }

  async start(): Promise<void> {
    if (this.worker) return;
    const connection = this.redis.options;
    this.queue = new Queue('w47-gamification', { connection, defaultJobOptions: QUEUE_JOB_DEFAULTS });
    await this.queue.upsertJobScheduler('tick', { pattern: '40 * * * *' }, { name: 'tick' });
    this.worker = new Worker('w47-gamification', () => this.tick(), { connection, concurrency: 1 });
    this.worker.on('error', (e) => this.log.error(e.message));
  }

  async stop(): Promise<void> {
    const [w, q] = [this.worker, this.queue];
    this.worker = undefined;
    this.queue = undefined;
    await w?.close();
    await q?.close();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  async tick(): Promise<void> {
    for (const t of await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`)) {
      try {
        await this.svc.finalizeDue(t.id);
        await this.svc.evaluateBadges(t.id);
      } catch (e) {
        this.log.warn(`gamification tick failed for ${t.id}: ${(e as Error).message}`);
      }
    }
  }
}

@Module({
  imports: [S2CommonModule, S4Module],
  controllers: [GamificationController],
  providers: [GamificationService, CallCentreBoardService, GamificationHooks, GamificationSchedules],
  exports: [GamificationService],
})
export class GamificationModule {}
