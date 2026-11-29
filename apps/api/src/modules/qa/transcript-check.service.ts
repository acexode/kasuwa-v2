import { Injectable, Logger, OnApplicationShutdown, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { WorkerRegistry } from '../../core/events/worker-registry';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AiGateway } from '../ai/gateway/gateway.service';
import { ScriptGraph, type ScriptGraphT } from '../scripting/graph';
import type { TranscriptLine } from './review.logic';
import { QaSettingsService } from './qa-settings.service';
import { checkTranscript, flagsFromResults, stepsToCheck, type StepResult } from './transcript-check.logic';

export const BACKFILL_DAYS = 30;
const BATCH = 200;
const TICK_MS = 10 * 60_000;

export type CheckOutcome = { outcome: 'checked' | 'no_script' | 'no_steps' | 'no_transcript'; flags: string[]; aiUsed: boolean };

/**
 * Compliance flags from transcripts: for every call with a transcript and a script run, the verbatim statements and the identity check
 * of the script that ran are matched against what the agent said. The decision is deterministic; an AI provider, when configured, is
 * asked only about borderline matches and its answer is optional. Flags are stored in `qa_call_flag` with their evidence.
 */
@Injectable()
export class TranscriptCheckService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(TranscriptCheckService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly workers: WorkerRegistry,
    private readonly qaSettings: QaSettingsService,
    @Optional() private readonly ai?: AiGateway,
  ) {}

  onModuleInit(): void {
    this.workers.register({ name: 'w16d-transcript-checks', start: () => this.start(), stop: () => this.stop() });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  onApplicationShutdown(): void {
    void this.stop();
  }

  /** Catches up on transcripts nobody has checked yet (and re-checks edited ones), a batch per tenant. */
  async tick(): Promise<number> {
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    let n = 0;
    for (const t of tenants) {
      try {
        n += (await this.backfill(systemContext(t.id, { type: 'system', id: 'transcript-checks' }), { days: BACKFILL_DAYS })).checked;
      } catch (e) {
        this.log.warn(`transcript checks for ${t.id} failed: ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** The job that runs after a transcript is stored. */
  @OnKasuwaEvent('call.transcript_stored')
  async onTranscriptStored(event: KasuwaEvent): Promise<void> {
    if (!event.recordId) return;
    await this.checkCall(systemContext(event.tenantId, { type: 'system', id: 'transcript-checks' }), event.recordId);
  }

  /** Checks the calls of the last `days` days whose transcript has not been checked since it was stored. `force` re-checks them all. */
  async backfill(ctx: RequestContext, f: { days?: number; force?: boolean; limit?: number } = {}): Promise<{ checked: number; remaining: number }> {
    const sys = ctx.actor.type === 'system';
    if (!sys) this.permissions.assertFlag(ctx, PermissionFlag.QA_MANAGE);
    const days = Math.min(Math.max(f.days ?? BACKFILL_DAYS, 1), 90);
    const limit = Math.min(f.limit ?? BATCH, 1000);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const runner = sys ? ctx : systemContext(ctx.tenantId, { type: 'system', id: 'transcript-checks' });
    const todo = await this.db.withTenantTx(runner, (tx) => rows<{ call_id: string }>(tx, sql`select t.call_id from call_transcript t join call_record c on c.id = t.call_id and c.deleted_at is null
      left join qa_transcript_check k on k.call_id = t.call_id
      where c.started_at >= ${since} and (${f.force ?? false}::boolean or k.id is null or k.checked_at < t.updated_at) order by c.started_at desc`));
    let checked = 0;
    for (const t of todo.slice(0, limit)) {
      await this.checkCall(runner, t.call_id).then(() => { checked++; }, (e: Error) => this.log.warn(`check of call ${t.call_id} failed: ${e.message}`));
    }
    return { checked, remaining: Math.max(0, todo.length - checked) };
  }

  /** Checks one call and rewrites its transcript-sourced flags. Idempotent. */
  async checkCall(ctx: RequestContext, callId: string): Promise<CheckOutcome> {
    const data = await this.db.withTenantTx(ctx, async (tx) => {
      const call = await row<{ programme_id: string | null }>(tx, sql`select programme_id from call_record where id = ${callId} and deleted_at is null`);
      const t = await row<{ lines: TranscriptLine[] }>(tx, sql`select lines from call_transcript where call_id = ${callId}`);
      const run = await row<{ script_version_id: string; path: string[]; graph: unknown }>(tx, sql`select r.script_version_id, r.path, v.graph from script_run r join call_script_version v on v.id = r.script_version_id
        where r.call_id = ${callId} order by r.started_at desc limit 1`);
      return { call, lines: t?.lines ?? null, run };
    });
    if (!data.call || !data.lines) return { outcome: 'no_transcript', flags: [], aiUsed: false };

    let outcome: CheckOutcome['outcome'] = 'no_script';
    let results: StepResult[] = [];
    let graph: ScriptGraphT | null = null;
    if (data.run) {
      const parsed = ScriptGraph.safeParse(data.run.graph);
      if (parsed.success) graph = parsed.data;
    }
    if (data.run && graph) {
      const steps = stepsToCheck(graph, data.run.path);
      outcome = steps.length ? 'checked' : 'no_steps';
      results = checkTranscript(steps, data.lines);
    }
    const useAi = (await this.db.withTenantTx(ctx, (tx) => this.qaSettings.load(tx))).aiSecondOpinion;
    const second = useAi ? await this.secondOpinion(ctx, results, data.lines) : { results, used: false };
    const drafts = flagsFromResults(second.results);
    if (second.used) for (const d of drafts) d.evidence = { ...d.evidence, aiUsed: true };

    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from qa_call_flag where call_id = ${callId} and source = 'transcript'`);
      for (const d of drafts) {
        await tx.execute(sql`insert into qa_call_flag (tenant_id, programme_id, call_id, kind, severity, at_ms, source, evidence)
          values (${ctx.tenantId}, ${data.call!.programme_id}, ${callId}, ${d.kind}, ${d.severity}, ${d.atMs}, 'transcript', ${JSON.stringify(d.evidence)}::jsonb)
          on conflict (call_id, kind) do update set severity = excluded.severity, at_ms = excluded.at_ms, source = excluded.source, evidence = excluded.evidence
          where qa_call_flag.source = 'transcript'`);
      }
      await tx.execute(sql`insert into qa_transcript_check (tenant_id, programme_id, call_id, script_version_id, outcome, flags, ai_used)
        values (${ctx.tenantId}, ${data.call!.programme_id}, ${callId}, ${data.run?.script_version_id ?? null}, ${outcome}, ${drafts.length}, ${second.used})
        on conflict (call_id) do update set script_version_id = excluded.script_version_id, outcome = excluded.outcome, flags = excluded.flags, ai_used = excluded.ai_used, checked_at = now()`);
    });
    return { outcome, flags: drafts.map((d) => d.kind), aiUsed: second.used };
  }

  /**
   * Borderline matches only: asks the model whether the agent really said it. Never required; any failure (no provider, over the limit,
   * a bad answer) leaves the borderline match as it was, which becomes a warning flag.
   */
  private async secondOpinion(ctx: RequestContext, results: StepResult[], lines: TranscriptLine[]): Promise<{ results: StepResult[]; used: boolean }> {
    const open = results.filter((r) => r.verdict === 'borderline');
    if (!this.ai || open.length === 0) return { results, used: false };
    const heard = lines.filter((l) => l.speaker === 'agent').map((l) => l.text).join('\n').slice(0, 6000);
    let used = false;
    const out: StepResult[] = [];
    for (const r of results) {
      if (r.verdict !== 'borderline') { out.push(r); continue; }
      try {
        const res = await this.ai.complete({
          ctx, purpose: 'qa.compliance_check', tier: 'fast', maxTokens: 200,
          system: 'You check call-centre compliance. Decide whether the agent said the required statement, allowing for small wording changes, translation and speech-to-text errors. Reply with JSON only: {"said": true|false, "reason": "<one short sentence>"}.',
          messages: [{ role: 'user', content: `Required statement:\n${r.expected}\n\nWhat the agent said:\n${heard}` }],
          responseSchema: { type: 'object', properties: { said: { type: 'boolean' }, reason: { type: 'string' } }, required: ['said'] },
        });
        const parsed = JSON.parse(res.text) as { said?: unknown };
        if (typeof parsed.said !== 'boolean') { out.push(r); continue; }
        used = true;
        out.push({ ...r, verdict: parsed.said ? 'pass' : 'miss' });
      } catch (e) {
        this.log.debug(`second opinion skipped: ${(e as Error).message}`);
        out.push(r);
      }
    }
    return { results: out, used };
  }
}
