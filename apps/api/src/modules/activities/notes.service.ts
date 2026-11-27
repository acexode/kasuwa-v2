import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { OutboxService } from '../../core/events/outbox.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { MentionsService } from './mentions.service';
import { toMarkdown, toPlainText } from './rich-text';

export const TargetSchema = z.object({ object: z.string().min(1), id: z.string().uuid() });
export type Target = z.infer<typeof TargetSchema>;

export const NoteInputSchema = z.object({
  title: z.string().default(''),
  body: z.record(z.string(), z.unknown()).default({ type: 'doc', content: [] }),
  targets: z.array(TargetSchema).default([]),
});
export type NoteInput = z.infer<typeof NoteInputSchema>;

export type Note = {
  id: string; title: string; body: unknown; bodyMarkdown: string; bodyText: string; targets: Target[];
  createdAt: string; updatedAt: string; createdBy: unknown;
};
type Row = { id: string; title: string; body: unknown; created_at: string; updated_at: string; created_by: unknown; body_markdown: string | null; body_text: string | null };

const actorJson = (ctx: RequestContext) => JSON.stringify({ source: ctx.actor.type.toUpperCase(), name: ctx.actor.id, workspaceMemberId: ctx.memberId });

@Injectable()
export class NotesService {
  constructor(private readonly dbs: DbService, private readonly outbox: OutboxService, private readonly mentions: MentionsService, @Optional() private readonly permissions?: PermissionService) {}

  /** Notes are a standard object: writes obey the actor's object permissions like any records write. */
  private guard(ctx: RequestContext, action: 'create' | 'update' | 'softDelete'): Promise<void> | undefined {
    return this.permissions?.assertObject(ctx, 'note', action);
  }

  private async hydrate(ctx: RequestContext, rs: Row[]): Promise<Note[]> {
    if (!rs.length) return [];
    const ids = rs.map((r) => r.id);
    const targets = await this.dbs.withTenantTx(ctx, (tx) => rows<{ note_id: string; target_object: string; target_id: string }>(tx, sql`
      select note_id, target_object, target_id from note_target where deleted_at is null and note_id = any(${sql.raw(`'{${ids.join(',')}}'::uuid[]`)})`));
    return rs.map((r) => ({
      id: r.id, title: r.title, body: r.body, bodyMarkdown: r.body_markdown ?? '', bodyText: r.body_text ?? '', createdAt: r.created_at,
      updatedAt: r.updated_at, createdBy: r.created_by,
      targets: targets.filter((t) => t.note_id === r.id).map((t) => ({ object: t.target_object, id: t.target_id })),
    }));
  }

  async create(ctx: RequestContext, raw: NoteInput): Promise<Note> {
    const input = NoteInputSchema.parse(raw);
    await this.guard(ctx, 'create');
    const { id, newMentions } = await this.dbs.withTenantTx(ctx, async (tx) => {
      const n = await row<{ id: string }>(tx, sql`
        insert into note (tenant_id, title, body, created_by, updated_by)
        values (${ctx.tenantId}, ${input.title}, ${JSON.stringify(input.body)}::jsonb, ${actorJson(ctx)}::jsonb, ${actorJson(ctx)}::jsonb) returning id`);
      await tx.execute(sql`insert into note_content (note_id, tenant_id, body_json, body_markdown, body_text)
        values (${n!.id}, ${ctx.tenantId}, ${JSON.stringify(input.body)}::jsonb, ${toMarkdown(input.body)}, ${toPlainText(input.body)})`);
      await this.outbox.emit(tx, ctx, { type: 'record.created', object: 'note', recordId: n!.id, payload: { record: { id: n!.id, title: input.title, body: input.body }, programmeId: null } });
      for (const t of input.targets) await this.linkTarget(tx, ctx, n!.id, t);
      const added = await this.mentions.sync(tx, ctx, { type: 'note', id: n!.id, title: input.title || toPlainText(input.body).slice(0, 80), link: this.link(input.targets[0]) }, input.body);
      return { id: n!.id, newMentions: added };
    });
    await this.mentions.notifyNew(ctx, { type: 'note', id, title: input.title || toPlainText(input.body).slice(0, 80), link: this.link(input.targets[0]) }, newMentions);
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: string, patch: Partial<Pick<NoteInput, 'title' | 'body'>>): Promise<Note> {
    await this.guard(ctx, 'update');
    const added = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<{ title: string; body: unknown }>(tx, sql`select title, body from note where id = ${id} and deleted_at is null`);
      if (!cur) throw new NotFoundException('Note not found');
      const title = patch.title ?? cur.title;
      const body = patch.body ?? cur.body;
      await tx.execute(sql`update note set title = ${title}, body = ${JSON.stringify(body)}::jsonb, updated_at = now(), updated_by = ${actorJson(ctx)}::jsonb where id = ${id}`);
      await tx.execute(sql`insert into note_content (note_id, tenant_id, body_json, body_markdown, body_text)
        values (${id}, ${ctx.tenantId}, ${JSON.stringify(body)}::jsonb, ${toMarkdown(body)}, ${toPlainText(body)})
        on conflict (note_id) do update set body_json = excluded.body_json, body_markdown = excluded.body_markdown, body_text = excluded.body_text, updated_at = now()`);
      const first = await row<{ target_object: string; target_id: string }>(tx, sql`select target_object, target_id from note_target where note_id = ${id} limit 1`);
      const link = this.link(first ? { object: first.target_object, id: first.target_id } : undefined);
      return { list: await this.mentions.sync(tx, ctx, { type: 'note', id, title: title || toPlainText(body).slice(0, 80), link }, body), title, link };
    });
    await this.mentions.notifyNew(ctx, { type: 'note', id, title: added.title, link: added.link }, added.list);
    return this.get(ctx, id);
  }

  async get(ctx: RequestContext, id: string): Promise<Note> {
    const rs = await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`
      select n.id, n.title, n.body, n.created_at, n.updated_at, n.created_by, c.body_markdown, c.body_text
      from note n left join note_content c on c.note_id = n.id where n.id = ${id} and n.deleted_at is null`));
    if (!rs.length) throw new NotFoundException('Note not found');
    return (await this.hydrate(ctx, rs))[0]!;
  }

  async listForTarget(ctx: RequestContext, target: Target): Promise<Note[]> {
    const rs = await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`
      select n.id, n.title, n.body, n.created_at, n.updated_at, n.created_by, c.body_markdown, c.body_text
      from note n join note_target t on t.note_id = n.id and t.deleted_at is null
      left join note_content c on c.note_id = n.id
      where t.target_object = ${target.object} and t.target_id = ${target.id} and n.deleted_at is null
      order by n.created_at desc`));
    return this.hydrate(ctx, rs);
  }

  async addTarget(ctx: RequestContext, id: string, t: Target): Promise<void> {
    await this.guard(ctx, 'update');
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const n = await row<{ title: string }>(tx, sql`select title from note where id = ${id} and deleted_at is null`);
      if (!n) throw new NotFoundException('Note not found');
      const dup = await row(tx, sql`select 1 from note_target where note_id = ${id} and target_object = ${t.object} and target_id = ${t.id} and deleted_at is null`);
      if (dup) return;
      await this.linkTarget(tx, ctx, id, t);
    });
  }

  async removeTarget(ctx: RequestContext, id: string, t: Target): Promise<void> {
    await this.guard(ctx, 'update');
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const gone = await rows<{ id: string }>(tx, sql`delete from note_target where note_id = ${id} and target_object = ${t.object} and target_id = ${t.id} returning id`);
      for (const g of gone) {
        await this.outbox.emit(tx, ctx, { type: 'record.deleted', object: 'noteTarget', recordId: g.id,
          payload: { record: { id: g.id, noteId: id, targetObject: t.object, targetId: t.id }, programmeId: null } });
      }
    });
  }

  /** Inserts the link and emits the event the foundation timeline subscriber turns into `linked-note.created`. */
  private async linkTarget(tx: Tx, ctx: RequestContext, noteId: string, t: Target): Promise<void> {
    const r = await row<{ id: string }>(tx, sql`insert into note_target (tenant_id, note_id, target_object, target_id) values (${ctx.tenantId}, ${noteId}, ${t.object}, ${t.id}) returning id`);
    await this.outbox.emit(tx, ctx, { type: 'record.created', object: 'noteTarget', recordId: r!.id,
      payload: { record: { id: r!.id, noteId, targetObject: t.object, targetId: t.id }, programmeId: null } });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.guard(ctx, 'softDelete');
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update note set deleted_at = now() where id = ${id} and deleted_at is null returning id`);
      if (!r) throw new NotFoundException('Note not found');
    });
  }

  /** Search across rich-text plain text (feeds S3's search index later). */
  async search(ctx: RequestContext, q: string, limit = 20): Promise<Note[]> {
    const rs = await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`
      select n.id, n.title, n.body, n.created_at, n.updated_at, n.created_by, c.body_markdown, c.body_text
      from note n join note_content c on c.note_id = n.id
      where n.deleted_at is null and (c.body_text ilike ${'%' + q.replace(/[%_]/g, '\\$&') + '%'} or n.title ilike ${'%' + q.replace(/[%_]/g, '\\$&') + '%'})
      order by n.updated_at desc limit ${limit}`));
    return this.hydrate(ctx, rs);
  }

  private link(t?: Target): string {
    return t ? `/objects/${t.object}/${t.id}` : '/';
  }
}
