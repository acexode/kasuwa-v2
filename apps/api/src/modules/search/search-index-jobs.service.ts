import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { SearchService } from './search.service';

export type IndexJobStatus = {
  id: string; object: string; status: 'queued' | 'running' | 'done' | 'failed'; total: number; processed: number;
  error: string | null; startedAt: string | null; finishedAt: string | null;
};
type JobRow = { id: string; object: string; status: IndexJobStatus['status']; total: number; processed: number; error: string | null; started_at: string | null; finished_at: string | null; updated_at: string };
const toStatus = (r: JobRow): IndexJobStatus => ({ id: r.id, object: r.object, status: r.status, total: r.total, processed: r.processed, error: r.error, startedAt: r.started_at, finishedAt: r.finished_at });

const BATCH = 200;
/** A running build that has not reported progress for this long was lost with its process (restart, crash). */
const STALE_MS = 10 * 60_000;

/**
 * Search index builds (after changing searchable fields, or a manual rebuild) run in the background so the request
 * returns at once. Progress is kept in `search_index_job` for the admin page. The old documents stay searchable until
 * the build finishes, then the ones it did not touch are removed.
 */
@Injectable()
export class SearchIndexJobsService {
  private readonly log = new Logger(SearchIndexJobsService.name);
  private readonly active = new Set<string>();

  constructor(private readonly dbs: DbService, private readonly defs: DefsService, private readonly search: SearchService) {}

  /** Queues a build and returns its status. A build already queued or running for the object is reused. */
  async start(ctx: RequestContext, object: string): Promise<IndexJobStatus> {
    const job = await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update search_index_job set status = 'failed', error = 'Interrupted', finished_at = now()
        where object = ${object} and status in ('queued', 'running') and updated_at < now() - ${`${STALE_MS} milliseconds`}::interval`);
      const open = await row<JobRow>(tx, sql`select * from search_index_job where object = ${object} and status in ('queued', 'running') order by created_at desc limit 1`);
      if (open) return { r: open, fresh: false };
      const r = await row<JobRow>(tx, sql`insert into search_index_job (tenant_id, object) values (${ctx.tenantId}, ${object}) returning *`);
      return { r: r!, fresh: true };
    });
    if (job.fresh) setImmediate(() => void this.run(ctx.tenantId, job.r.id, object));
    return toStatus(job.r);
  }

  /** Latest build for the object, or null when none was ever started. */
  async latest(ctx: RequestContext, object: string): Promise<IndexJobStatus | null> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<JobRow>(tx, sql`select * from search_index_job where object = ${object} order by created_at desc limit 1`));
    if (!r) return null;
    const lost = (r.status === 'running' || r.status === 'queued') && !this.active.has(r.id) && Date.now() - new Date(r.updated_at).getTime() > STALE_MS;
    return lost ? { ...toStatus(r), status: 'failed', error: 'Interrupted' } : toStatus(r);
  }

  private async run(tenantId: string, jobId: string, object: string): Promise<void> {
    const sys = systemContext(tenantId);
    this.active.add(jobId);
    try {
      const { ids, startedAt } = await this.dbs.withTenantTx(sys, async (tx) => {
        const o = (await this.defs.load(tx)).byApiName.get(object);
        if (!o) throw new Error(`Unknown object ${object}`);
        const list = await this.search.indexableIds(tx, o);
        const s = await row<{ now: string }>(tx, sql`select now()::text as now`);
        await tx.execute(sql`update search_index_job set status = 'running', total = ${list.length}, started_at = now(), updated_at = now() where id = ${jobId}`);
        return { ids: list, startedAt: s!.now };
      });
      let done = 0;
      for (let i = 0; i < ids.length; i += BATCH) {
        const chunk = ids.slice(i, i + BATCH);
        await this.dbs.withTenantTx(sys, async (tx) => {
          const o = (await this.defs.load(tx)).byApiName.get(object);
          if (!o) throw new Error(`Unknown object ${object}`);
          for (const id of chunk) await this.search.indexRecord(tx, tenantId, o, id);
          done += chunk.length;
          await tx.execute(sql`update search_index_job set processed = ${done}, updated_at = now() where id = ${jobId}`);
        });
      }
      await this.dbs.withTenantTx(sys, async (tx) => {
        // Documents this build did not write belong to deleted records or to fields no longer searched.
        await tx.execute(sql`delete from search_doc where object = ${object} and updated_at < ${startedAt}::timestamptz`);
        await tx.execute(sql`update search_index_job set status = 'done', processed = ${ids.length}, finished_at = now(), updated_at = now() where id = ${jobId}`);
      });
    } catch (e) {
      this.log.warn(`search index build ${jobId} failed: ${(e as Error).message}`);
      const msg = (e as Error).message.slice(0, 500);
      await this.dbs.withTenantTx(sys, (tx) => tx.execute(sql`update search_index_job set status = 'failed', error = ${msg}, finished_at = now(), updated_at = now() where id = ${jobId}`)).catch(() => undefined);
    } finally {
      this.active.delete(jobId);
    }
  }
}
