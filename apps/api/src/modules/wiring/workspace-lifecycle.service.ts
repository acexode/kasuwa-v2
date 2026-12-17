import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { STORAGE_DRIVER, type StorageDriver } from '../files/storage';
import { TransactionalMail } from '../messaging/transactional/transactional';

/** Days before the purge that the owner gets a last reminder. */
export const REMINDER_DAYS = 7;

type GoneRow = { id: string; slug: string; name: string; purge_after: Date | string; notice: Date | string | null; reminder: Date | string | null };
type Gone = { id: string; slug: string; name: string; purge_after: Date; notice: Date | null; reminder: Date | null };
const at = (v: Date | string | null): Date | null => (v === null ? null : new Date(v));
type Person = { email: string; locale: string | null };

const day = (d: Date): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);

export type LifecycleResult = { notified: number; reminded: number; purged: number; filesRemoved: number; filesFailed: number };

/**
 * What happens after a workspace is deleted: members are told straight away, the owner gets a reminder a week before
 * the end of the grace period, and then the workspace is removed for good (rows via cascade, stored files one by one)
 * so its address can be used again. Every step is claimed on the tenant row, so a rerun never emails twice.
 */
@Injectable()
export class WorkspaceLifecycleService {
  private readonly log = new Logger('WorkspaceLifecycle');
  constructor(
    private readonly db: DbService,
    private readonly mail: TransactionalMail,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
  ) {}

  private url(slug: string): string {
    return `${(process.env.WEB_URL ?? 'http://localhost:3100').replace(/\/$/, '')}/${slug}`;
  }

  private members(tenantId: string, ownerOnly: boolean): Promise<Person[]> {
    return this.db.withTenantTx(systemContext(tenantId), (tx) => rows<Person>(tx, sql`
      select u.email, u.locale from tenant_member m join "user" u on u.id = m.user_id
      where m.tenant_id = ${tenantId} and m.status = 'active' ${ownerOnly ? sql`and m.id = (select id from tenant_member where tenant_id = ${tenantId} order by created_at asc, id asc limit 1)` : sql``}`));
  }

  private async tell(people: Person[], stage: 'deleted' | 'reminder' | 'purged', t: Gone): Promise<void> {
    for (const p of people) {
      try {
        await this.mail.send('workspaceDeletion', p.email, p.locale ?? undefined, { stage, workspace: t.name, date: day(t.purge_after), url: stage === 'purged' ? this.url('create-workspace') : this.url(t.slug) });
      } catch (e) {
        this.log.warn(`could not email ${stage} notice for ${t.slug}: ${(e as Error).message}`);
      }
    }
  }

  /** One pass over every deleted workspace. Exposed for tests and the schedule. */
  async run(now: Date = new Date()): Promise<number> {
    const r: LifecycleResult = { notified: 0, reminded: 0, purged: 0, filesRemoved: 0, filesFailed: 0 };
    const found = await rows<GoneRow>(this.db.ownerDb, sql`
      select id, slug, name, purge_after, deletion_notice_sent_at as notice, deletion_reminder_sent_at as reminder
      from tenant where status = 'deleted' and purge_after is not null order by purge_after`);
    const gone: Gone[] = found.map((g) => ({ ...g, purge_after: new Date(g.purge_after), notice: at(g.notice), reminder: at(g.reminder) }));
    for (const t of gone) {
      try {
        if (t.purge_after.getTime() <= now.getTime()) await this.purge(t, r);
        else {
          if (!t.notice) await this.claim(t, 'deletion_notice_sent_at', 'deleted', false, r, 'notified');
          const due = t.purge_after.getTime() - REMINDER_DAYS * 86_400_000 <= now.getTime();
          if (due && !t.reminder) await this.claim(t, 'deletion_reminder_sent_at', 'reminder', true, r, 'reminded');
        }
      } catch (e) {
        this.log.error(`lifecycle failed for ${t.slug}: ${(e as Error).message}`);
      }
    }
    if (r.notified + r.reminded + r.purged) this.log.log(JSON.stringify(r));
    return r.notified + r.reminded + r.purged;
  }

  private async claim(t: Gone, column: 'deletion_notice_sent_at' | 'deletion_reminder_sent_at', stage: 'deleted' | 'reminder', ownerOnly: boolean, r: LifecycleResult, counter: 'notified' | 'reminded'): Promise<void> {
    // Claim first so two workers never both send; a failed send is only logged (a notice is not worth blocking the purge).
    const claimed = await rows<{ id: string }>(this.db.ownerDb, sql`update tenant set ${sql.raw(column)} = now() where id = ${t.id} and ${sql.raw(column)} is null returning id`);
    if (!claimed.length) return;
    await this.tell(await this.members(t.id, ownerOnly), stage, t);
    r[counter] += 1;
  }

  private async purge(t: Gone, r: LifecycleResult): Promise<void> {
    // Everything we need after the rows are gone is read first: the stored-file keys and the owner to tell.
    const keys = (await this.db.withTenantTx(systemContext(t.id), (tx) => rows<{ storage_key: string }>(tx, sql`select storage_key from stored_file where tenant_id = ${t.id}`))).map((k) => k.storage_key);
    const owner = await this.members(t.id, true);
    const done = await rows<{ id: string }>(this.db.ownerDb, sql`delete from tenant where id = ${t.id} and status = 'deleted' returning id`);
    if (!done.length) return;
    for (const key of keys) {
      try { await this.storage.delete(key); r.filesRemoved += 1; } catch (e) { r.filesFailed += 1; this.log.warn(`could not remove file ${key} of ${t.slug}: ${(e as Error).message}`); }
    }
    r.purged += 1;
    await this.tell(owner, 'purged', t);
  }
}
