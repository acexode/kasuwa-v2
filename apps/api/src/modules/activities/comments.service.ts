import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { TimelineActivityService } from '../timeline/timeline.service';
import { MentionsService } from './mentions.service';
import { TargetSchema, type Target } from './notes.service';
import { toPlainText } from './rich-text';

export const CommentInputSchema = z.object({
  target: TargetSchema,
  body: z.record(z.string(), z.unknown()),
  parentId: z.string().uuid().nullable().optional(),
});
export type CommentInput = z.infer<typeof CommentInputSchema>;

export type Comment = {
  id: string; parentId: string | null; authorMemberId: string | null; body: unknown; bodyText: string;
  createdAt: string; updatedAt: string; replies: Comment[];
};
type Row = { id: string; parent_id: string | null; author_member_id: string | null; body: unknown; body_text: string; created_at: string; updated_at: string };
const toComment = (r: Row): Comment => ({
  id: r.id, parentId: r.parent_id, authorMemberId: r.author_member_id, body: r.body, bodyText: r.body_text, createdAt: r.created_at, updatedAt: r.updated_at, replies: [],
});

/** Nests replies under their parent (one level of nesting is shown; deeper replies attach to their closest ancestor). */
export function threadComments(flat: Comment[]): Comment[] {
  const byId = new Map(flat.map((c) => [c.id, c]));
  const roots: Comment[] = [];
  for (const c of flat) {
    const parent = c.parentId ? byId.get(c.parentId) : undefined;
    if (parent) parent.replies.push(c);
    else roots.push(c);
  }
  return roots;
}

@Injectable()
export class CommentsService {
  constructor(private readonly dbs: DbService, private readonly timeline: TimelineActivityService, private readonly mentions: MentionsService) {}

  async create(ctx: RequestContext, raw: CommentInput): Promise<Comment> {
    const input = CommentInputSchema.parse(raw);
    const text = toPlainText(input.body);
    if (!text && !JSON.stringify(input.body).includes('"mention"')) throw new BadRequestException('Comment is empty');
    const link = `/objects/${input.target.object}/${input.target.id}`;
    const res = await this.dbs.withTenantTx(ctx, async (tx) => {
      if (input.parentId) {
        const p = await row<{ target_id: string }>(tx, sql`select target_id from record_comment where id = ${input.parentId} and deleted_at is null`);
        if (!p || p.target_id !== input.target.id) throw new BadRequestException('Parent comment belongs to another record');
      }
      const r = await row<Row>(tx, sql`
        insert into record_comment (tenant_id, target_object, target_id, parent_id, author_member_id, body, body_text)
        values (${ctx.tenantId}, ${input.target.object}, ${input.target.id}, ${input.parentId ?? null}, ${ctx.memberId}, ${JSON.stringify(input.body)}::jsonb, ${text}) returning *`);
      await this.timeline.recordInTx(tx, ctx, { name: 'comment.added', target: input.target, linked: { object: 'comment', id: r!.id, name: text.slice(0, 80) } });
      const mentioned = await this.mentions.sync(tx, ctx, { type: 'comment', id: r!.id, title: text.slice(0, 80), link }, input.body);
      return { r: r!, mentioned };
    });
    await this.mentions.notifyNew(ctx, { type: 'comment', id: res.r.id, title: text.slice(0, 80), link }, res.mentioned);
    return toComment(res.r);
  }

  async list(ctx: RequestContext, target: Target): Promise<Comment[]> {
    const rs = await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`
      select * from record_comment where target_object = ${target.object} and target_id = ${target.id} and deleted_at is null order by created_at`));
    return threadComments(rs.map(toComment));
  }

  async edit(ctx: RequestContext, id: string, body: Record<string, unknown>): Promise<Comment> {
    const text = toPlainText(body);
    const res = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<Row & { target_object: string; target_id: string }>(tx, sql`select * from record_comment where id = ${id} and deleted_at is null`);
      if (!cur) throw new NotFoundException('Comment not found');
      if (cur.author_member_id !== ctx.memberId) throw new ForbiddenException('Only the author can edit a comment');
      const r = await row<Row>(tx, sql`update record_comment set body = ${JSON.stringify(body)}::jsonb, body_text = ${text}, updated_at = now() where id = ${id} returning *`);
      const link = `/objects/${cur.target_object}/${cur.target_id}`;
      return { r: r!, link, mentioned: await this.mentions.sync(tx, ctx, { type: 'comment', id, title: text.slice(0, 80), link }, body) };
    });
    await this.mentions.notifyNew(ctx, { type: 'comment', id, title: text.slice(0, 80), link: res.link }, res.mentioned);
    return toComment(res.r);
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<{ author_member_id: string | null }>(tx, sql`select author_member_id from record_comment where id = ${id} and deleted_at is null`);
      if (!cur) throw new NotFoundException('Comment not found');
      if (cur.author_member_id !== ctx.memberId) throw new ForbiddenException('Only the author can delete a comment');
      await tx.execute(sql`update record_comment set deleted_at = now() where id = ${id}`);
    });
  }
}
