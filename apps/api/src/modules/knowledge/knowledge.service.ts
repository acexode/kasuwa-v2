import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import type { KbArticlePublic, KbSearchHit } from '../service/ports';
import type { KbStatus } from '../service/standard-objects';
import { articleText, EMBED_DIM, EMBED_MODEL, fuse, hashEmbed, KB_EMBEDDER, slugify, toTsQueryText, toVectorLiteral, type KbEmbedder } from './embedding';
import { canApprove, nextStatus, type KbAction } from './workflow';

export type SearchOptions = {
  /** `public` = published + public visibility (portal, chatbots). `internal` = every published article (agents). */
  scope: 'public' | 'internal';
  locale?: string;
  limit?: number;
  categoryId?: string;
  programmeId?: string | null;
  /** Record this as a user search (agent search box, portal search) so empty results show up as knowledge gaps. */
  log?: 'agent' | 'portal';
};

type CatRow = { id: string; parent_id: string | null; name: string; slug: string; position: number };
const catView = (c: CatRow) => ({ id: c.id, parentId: c.parent_id, name: c.name, slug: c.slug, position: c.position });

const CONTENT_FIELDS = ['title', 'summary', 'body'] as const;

/** Transactions whose edit is folded into the current draft version, so the write hook does not bump it. */
const COALESCED_TX = new WeakSet<object>();
/** An editing session ends after this long without a save. */
export const KB_SESSION_MS = 30 * 60 * 1000;

@Injectable()
export class KnowledgeService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly perms: PermissionService,
    @Optional() @Inject(KB_EMBEDDER) private readonly embedder?: KbEmbedder,
  ) {}

  onModuleInit(): void {
    // The records API is the only write path, so the review flow is enforced here and applies to every client.
    this.hooks.register({
      id: 'w43-kb-review', objects: ['knowledgeArticle'], ops: ['create', 'update'], order: 40,
      run: ({ ctx, op, before, patch, system, tx }) => {
        if (op === 'create') {
          if (patch.status !== undefined && patch.status !== 'draft' && ctx.actor.type !== 'system') throw unprocessable('New articles start as drafts', [{ field: 'status', message: 'Must be draft' }]);
          return;
        }
        if (!before) return;
        const from = before.status as KbStatus;
        if (patch.status !== undefined && patch.status !== from) {
          const action: KbAction | undefined = ({ in_review: 'submit', published: 'approve', archived: 'archive', draft: from === 'archived' ? 'restore' : 'reject' } as Record<string, KbAction>)[patch.status as string];
          if (!action || !nextStatus(from, action)) throw unprocessable(`An article cannot go from ${from} to ${String(patch.status)}`, [{ field: 'status', message: 'Invalid transition' }]);
          if (action === 'approve' || action === 'reject') {
            if (!ctx.permissionFlags.has(PermissionFlag.KB_PUBLISH)) throw forbidden('Missing permission: KB_PUBLISH');
            const author = ((before.createdBy ?? {}) as { id?: string }).id ?? null;
            if (action === 'approve' && !canApprove(author, ctx.memberId, ctx.actor.type === 'system')) throw unprocessable('The author cannot approve their own article', [{ field: 'status', message: 'Needs another reviewer' }]);
            if (action === 'approve') { system!.publishedAt = new Date().toISOString(); system!.reviewerId = ctx.memberId; }
          }
        }
        const edited = CONTENT_FIELDS.some((f) => patch[f] !== undefined && patch[f] !== before[f]);
        if (edited) {
          if (from === 'published' && patch.status === undefined) patch.status = 'draft';
          // Autosaves inside one editing session keep editing the current draft version (see updateArticle).
          if (!COALESCED_TX.has(tx)) system!.version = (before.version as number) + 1;
        }
      },
    });
  }

  // ---- categories ---------------------------------------------------------------------------------------------

  async listCategories(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => (await rows<CatRow>(tx, sql`select * from kb_category order by position, name`)).map(catView));
  }

  async createCategory(ctx: RequestContext, i: { name: string; parentId?: string | null; position?: number }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      let slug = slugify(i.name);
      for (let n = 2; await row(tx, sql`select 1 from kb_category where slug = ${slug}`); n++) slug = `${slugify(i.name)}-${n}`;
      if (i.parentId && !(await row(tx, sql`select 1 from kb_category where id = ${i.parentId}`))) throw badRequest('Unknown parent category', [{ field: 'parentId', message: 'Not found' }]);
      const c = await row<CatRow>(tx, sql`insert into kb_category (tenant_id, parent_id, name, slug, position) values (${ctx.tenantId}, ${i.parentId ?? null}, ${i.name}, ${slug}, ${i.position ?? 0}) returning *`);
      return catView(c!);
    });
  }

  async updateCategory(ctx: RequestContext, id: string, i: { name?: string; parentId?: string | null; position?: number }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<CatRow>(tx, sql`select * from kb_category where id = ${id}`);
      if (!cur) throw notFound('Category not found');
      if (i.parentId === id) throw badRequest('A category cannot be its own parent');
      const c = await row<CatRow>(tx, sql`update kb_category set name = ${i.name ?? cur.name}, parent_id = ${i.parentId === undefined ? cur.parent_id : i.parentId}, position = ${i.position ?? cur.position} where id = ${id} returning *`);
      return catView(c!);
    });
  }

  async deleteCategory(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from kb_category where id = ${id}`);
      if (!r.rowCount) throw notFound('Category not found');
    });
  }

  // ---- articles -----------------------------------------------------------------------------------------------

  private async uniqueSlug(tx: Tx, locale: string, base: string, exceptId?: string): Promise<string> {
    let slug = base;
    for (let n = 2; await row(tx, sql`select 1 from knowledge_article where locale = ${locale} and slug = ${slug} and deleted_at is null and id <> ${exceptId ?? '00000000-0000-0000-0000-000000000000'}`); n++) slug = `${base}-${n}`;
    return slug;
  }

  /** Stores the vector next to the article so semantic search sees edits immediately. */
  private async index(tx: Tx, ctx: Pick<RequestContext, 'tenantId'>, a: { id: string; programmeId: string | null; title: string; summary: string | null; body: string }): Promise<void> {
    const text = articleText(a);
    let v: number[] | null = null;
    let model = EMBED_MODEL;
    if (this.embedder) {
      try { v = await this.embedder.embed(text); model = this.embedder.model; } catch { v = null; }
      if (v && v.length !== EMBED_DIM) v = null;
    }
    if (!v) { v = hashEmbed(text); model = EMBED_MODEL; }
    await tx.execute(sql`insert into kb_article_embedding (article_id, tenant_id, programme_id, model, embedding) values (${a.id}, ${ctx.tenantId}, ${a.programmeId}, ${model}, ${toVectorLiteral(v)}::vector)
      on conflict (article_id) do update set embedding = excluded.embedding, model = excluded.model, programme_id = excluded.programme_id, updated_at = now()`);
  }

  /** `editing` marks a version that later autosaves by the same author may keep updating; review actions and restores close it. */
  private async snapshot(tx: Tx, ctx: RequestContext, a: Record<string, unknown>, note?: string, editing = false): Promise<void> {
    await tx.execute(sql`insert into kb_article_version (tenant_id, programme_id, article_id, version, title, summary, body, note, created_by, editing)
      values (${ctx.tenantId}, ${(a.programmeId as string | null) ?? null}, ${a.id as string}, ${a.version as number}, ${a.title as string}, ${(a.summary as string | null) ?? null}, ${a.body as string}, ${note ?? null}, ${ctx.memberId}, ${editing})
      on conflict (article_id, version) do update set title = excluded.title, summary = excluded.summary, body = excluded.body, note = excluded.note, editing = excluded.editing, touched_at = now()`);
  }

  /** True when this author is still inside an open editing session on the article's current draft version. */
  private async inSession(tx: Tx, ctx: RequestContext, id: string, version: number): Promise<boolean> {
    return !!(await row(tx, sql`select 1 from kb_article_version where article_id = ${id} and version = ${version} and editing and created_by = ${ctx.memberId}
      and touched_at > now() - make_interval(secs => ${KB_SESSION_MS / 1000})`));
  }

  async createArticle(ctx: RequestContext, i: { title: string; body: string; summary?: string | null; categoryId?: string | null; locale?: string; visibility?: 'internal' | 'public'; slug?: string; translationGroupId?: string | null; programmeId?: string | null }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const locale = i.locale ?? 'en';
      const slug = await this.uniqueSlug(tx, locale, i.slug ? slugify(i.slug) : slugify(i.title));
      if (i.categoryId && !(await row(tx, sql`select 1 from kb_category where id = ${i.categoryId}`))) throw badRequest('Unknown category', [{ field: 'categoryId', message: 'Not found' }]);
      const a = await this.records.create(tx, ctx, 'knowledgeArticle', {
        title: i.title, body: i.body, summary: i.summary ?? null, categoryId: i.categoryId ?? null, locale, slug, visibility: i.visibility ?? 'internal', status: 'draft', version: 1,
        translationGroupId: i.translationGroupId ?? null, ...(i.programmeId ? { programmeId: i.programmeId } : {}),
      });
      await this.snapshot(tx, ctx, a, 'Created', true);
      await this.index(tx, ctx, { id: a.id as string, programmeId: (a.programmeId as string | null) ?? null, title: a.title as string, summary: (a.summary as string | null) ?? null, body: a.body as string });
      return a;
    });
  }

  async updateArticle(ctx: RequestContext, id: string, patch: { title?: string; body?: string; summary?: string | null; categoryId?: string | null; visibility?: 'internal' | 'public'; slug?: string; note?: string }, opts: { restore?: boolean } = {}) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.records.get(tx, ctx, 'knowledgeArticle', id);
      const { note, ...fields } = patch;
      if (cur.status === 'in_review') throw conflict('An article in review cannot be edited. Reject it back to draft first.');
      if (fields.slug !== undefined) fields.slug = await this.uniqueSlug(tx, cur.locale as string, slugify(fields.slug), id);
      const coalesce = !opts.restore && cur.status === 'draft' && await this.inSession(tx, ctx, id, cur.version as number);
      if (coalesce) COALESCED_TX.add(tx);
      const a = await this.records.update(tx, ctx, 'knowledgeArticle', id, fields);
      if (a.version !== cur.version) await this.snapshot(tx, ctx, a, note ?? (cur.status === 'published' ? 'Edited after publishing; sent back to draft' : 'Edited'), !opts.restore);
      else if (coalesce) await tx.execute(sql`update kb_article_version set title = ${a.title as string}, summary = ${(a.summary as string | null) ?? null}, body = ${a.body as string}, touched_at = now() where article_id = ${id} and version = ${a.version as number}`);
      await this.index(tx, ctx, { id, programmeId: (a.programmeId as string | null) ?? null, title: a.title as string, summary: (a.summary as string | null) ?? null, body: a.body as string });
      return a;
    });
  }

  /** Review actions. The write hook validates the transition and the approver; this adds the review note. */
  async transition(ctx: RequestContext, id: string, action: 'submit' | 'approve' | 'reject' | 'archive' | 'restore', input: { note?: string; reviewerId?: string | null } = {}) {
    const target: Record<string, KbStatus> = { submit: 'in_review', approve: 'published', reject: 'draft', archive: 'archived', restore: 'draft' };
    return this.db.withTenantTx(ctx, async (tx) => {
      const cur = await this.records.get(tx, ctx, 'knowledgeArticle', id);
      if (!nextStatus(cur.status as KbStatus, action)) throw unprocessable(`An article that is ${String(cur.status)} cannot be ${action === 'submit' ? 'submitted' : action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : action === 'archive' ? 'archived' : 'restored'}`);
      if (action === 'reject' && !input.note) throw badRequest('Say why the article is being sent back', [{ field: 'note', message: 'Required' }]);
      const patch: Record<string, unknown> = { status: target[action] };
      if (action === 'submit') { patch.reviewerId = input.reviewerId ?? null; patch.reviewNote = null; }
      if (action === 'reject') patch.reviewNote = input.note;
      if (action === 'approve') patch.reviewNote = input.note ?? null;
      const a = await this.records.update(tx, ctx, 'knowledgeArticle', id, patch);
      await this.snapshot(tx, ctx, a, `${action}${input.note ? `: ${input.note}` : ''}`).catch(() => undefined);
      void cur;
      return a;
    });
  }

  async versions(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'knowledgeArticle', id);
      return (await rows<{ version: number; title: string; summary: string | null; body: string; note: string | null; created_by: string | null; created_at: string }>(tx,
        sql`select version, title, summary, body, note, created_by, created_at from kb_article_version where article_id = ${id} order by version desc`))
        .map((v) => ({ version: v.version, title: v.title, summary: v.summary, body: v.body, note: v.note, createdBy: v.created_by, createdAt: toIso(v.created_at) }));
    });
  }

  async restoreVersion(ctx: RequestContext, id: string, version: number) {
    const v = (await this.versions(ctx, id)).find((x) => x.version === version);
    if (!v) throw notFound('Version not found');
    return this.updateArticle(ctx, id, { title: v.title, summary: v.summary, body: v.body, note: `Restored version ${version}` }, { restore: true });
  }

  /** Creates a draft in another locale, linked through the translation group. */
  async addTranslation(ctx: RequestContext, id: string, locale: string, input: { title?: string; body?: string; summary?: string | null } = {}) {
    const src = await this.db.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, 'knowledgeArticle', id));
    if (src.locale === locale) throw badRequest('That is the article\'s own locale', [{ field: 'locale', message: 'Pick a different locale' }]);
    const group = (src.translationGroupId as string | null) ?? src.id as string;
    const exists = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from knowledge_article where translation_group_id = ${group} and locale = ${locale} and deleted_at is null`));
    if (exists) throw conflict(`A ${locale} variant already exists`);
    if (!src.translationGroupId) await this.db.withTenantTx(ctx, (tx) => this.records.update(tx, ctx, 'knowledgeArticle', id, { translationGroupId: group }));
    return this.createArticle(ctx, {
      title: input.title ?? (src.title as string), body: input.body ?? (src.body as string), summary: input.summary === undefined ? (src.summary as string | null) : input.summary, categoryId: src.categoryId as string | null,
      locale, visibility: src.visibility as 'internal' | 'public', translationGroupId: group, programmeId: (src.programmeId as string | null) ?? null,
    });
  }

  /** Tickets an agent answered with this article (manual link or a link pasted in a reply). */
  async linkedTickets(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'knowledgeArticle', id);
      return rows<{ id: string; number: number; subject: string; status: string }>(tx, sql`select t.id, t.number, t.subject, t.status from ticket_article_link l join ticket t on t.id = l.ticket_id
        where l.article_id = ${id} and t.deleted_at is null order by l.created_at desc limit 50`);
    });
  }

  async translations(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const a = await this.records.get(tx, ctx, 'knowledgeArticle', id);
      const group = (a.translationGroupId as string | null) ?? (a.id as string);
      return (await rows<{ id: string; locale: string; slug: string | null; status: string; title: string }>(tx, sql`select id, locale, slug, status, title from knowledge_article
        where deleted_at is null and (id = ${a.id as string} or translation_group_id = ${group}) order by locale`));
    });
  }

  async feedback(tenantId: string, id: string, helpful: boolean): Promise<void> {
    await this.db.withTenantTx(systemContext(tenantId), async (tx) => {
      const r = await tx.execute(helpful
        ? sql`update knowledge_article set helpful_yes = helpful_yes + 1 where id = ${id} and status = 'published' and visibility = 'public'`
        : sql`update knowledge_article set helpful_no = helpful_no + 1 where id = ${id} and status = 'published' and visibility = 'public'`);
      if (!r.rowCount) throw notFound('Article not found');
    });
  }

  // ---- search -------------------------------------------------------------------------------------------------

  private scopeSql(o: SearchOptions) {
    const parts = [sql`a.deleted_at is null`, sql`a.status = 'published'`];
    if (o.scope === 'public') parts.push(sql`a.visibility = 'public'`);
    if (o.locale) parts.push(sql`a.locale = ${o.locale}`);
    if (o.categoryId) parts.push(sql`a.category_id = ${o.categoryId}`);
    if (o.programmeId) parts.push(sql`(a.programme_id is null or a.programme_id = ${o.programmeId})`);
    return sql.join(parts, sql` and `);
  }

  /** Hybrid search: Postgres full text and pgvector cosine similarity, merged by reciprocal-rank fusion. */
  async search(tx: Tx, query: string, o: SearchOptions): Promise<KbSearchHit[]> {
    const limit = Math.min(o.limit ?? 5, 25);
    const q = query.trim();
    if (!q) return [];
    const where = this.scopeSql(o);
    const ts = toTsQueryText(q);
    const fts = ts ? await rows<{ id: string }>(tx, sql`select a.id from knowledge_article a where ${where} and a.tsv @@ to_tsquery('simple', ${ts})
      order by ts_rank_cd(a.tsv, to_tsquery('simple', ${ts})) desc limit 20`) : [];
    let qv = hashEmbed(q);
    if (this.embedder) { try { const e = await this.embedder.embed(q); if (e.length === EMBED_DIM) qv = e; } catch { /* keep the local vector */ } }
    const lit = toVectorLiteral(qv);
    const vec = await rows<{ id: string; sim: number }>(tx, sql`select a.id, 1 - (e.embedding <=> ${lit}::vector) as sim from knowledge_article a join kb_article_embedding e on e.article_id = a.id
      where ${where} order by e.embedding <=> ${lit}::vector limit 20`);
    const semantic = vec.filter((v) => Number(v.sim) >= 0.12).map((v) => v.id);
    // Writer-set search terms: a term equal to the query, or contained in it, is a strong hit.
    const key = q.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const termHits = key.length >= 2 ? await rows<{ id: string }>(tx, sql`select a.id from knowledge_article a join kb_article_meta m on m.article_id = a.id
      where ${where} and exists (select 1 from unnest(m.search_terms) t where lower(t) = ${key} or ${key} like '%' || lower(t) || '%') limit 20`) : [];
    const ranked = fuse([termHits.map((f) => f.id), fts.map((f) => f.id), semantic]).slice(0, limit);
    if (!ranked.length) return [];
    const info = await rows<{ id: string; title: string; slug: string | null; summary: string | null; locale: string; category_id: string | null }>(tx,
      sql`select id, title, slug, summary, locale, category_id from knowledge_article a where a.id in (select jsonb_array_elements_text(${JSON.stringify(ranked.map((r) => r.id))}::jsonb)::uuid)`);
    const by = new Map(info.map((r) => [r.id, r]));
    return ranked.filter((r) => by.has(r.id)).map((r) => { const a = by.get(r.id)!; return { articleId: a.id, title: a.title, slug: a.slug, summary: a.summary, locale: a.locale, score: r.score, categoryId: a.category_id }; });
  }

  async searchFor(ctx: RequestContext, query: string, o: SearchOptions) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const hits = await this.search(tx, query, o);
      if (o.log) await this.logSearch(tx, ctx.tenantId, query, o.log, hits.length);
      return hits;
    });
  }

  /** Never lets a logging failure break a search. */
  async logSearch(tx: Tx, tenantId: string, query: string, source: 'agent' | 'portal' | 'bot', resultCount: number, answered: boolean | null = null): Promise<void> {
    const q = query.trim().slice(0, 300);
    const key = q.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (key.length < 3) return;
    try {
      await tx.execute(sql`savepoint kb_search_log`);
      await tx.execute(sql`insert into kb_search_log (tenant_id, query, query_key, source, result_count, answered) values (${tenantId}, ${q}, ${key}, ${source}, ${resultCount}, ${answered})`);
      await tx.execute(sql`release savepoint kb_search_log`);
    } catch {
      await tx.execute(sql`rollback to savepoint kb_search_log`).catch(() => undefined);
    }
  }

  /** Published articles related to a ticket, for the agent sidebar. */
  async suggestForText(ctx: RequestContext, text: string, limit = 5) {
    return this.searchFor(ctx, text, { scope: 'internal', limit });
  }

  /** Public read for the portal; also counts the view. */
  async readPublic(tenantId: string, idOrSlug: string, locale?: string): Promise<KbArticlePublic | null> {
    const sys = systemContext(tenantId);
    return this.db.withTenantTx(sys, async (tx) => {
      const isId = /^[0-9a-f-]{36}$/i.test(idOrSlug);
      const a = await row<{ id: string; title: string; slug: string | null; summary: string | null; body: string; locale: string; category_id: string | null; published_at: string | null; translation_group_id: string | null }>(tx,
        isId ? sql`select * from knowledge_article where id = ${idOrSlug} and status = 'published' and visibility = 'public' and deleted_at is null`
          : sql`select * from knowledge_article where slug = ${idOrSlug} and status = 'published' and visibility = 'public' and deleted_at is null ${locale ? sql`and locale = ${locale}` : sql``} order by (locale = ${locale ?? 'en'}) desc limit 1`);
      if (!a) return null;
      await tx.execute(sql`update knowledge_article set view_count = view_count + 1 where id = ${a.id}`);
      await tx.execute(sql`insert into kb_article_view_day (tenant_id, article_id, day, views) values (${tenantId}, ${a.id}, current_date, 1) on conflict (article_id, day) do update set views = kb_article_view_day.views + 1`);
      const group = a.translation_group_id ?? a.id;
      const tr = await rows<{ id: string; locale: string; slug: string | null }>(tx, sql`select id, locale, slug from knowledge_article where deleted_at is null and status = 'published' and visibility = 'public'
        and (id = ${group} or translation_group_id = ${group}) and id <> ${a.id}`);
      return { id: a.id, title: a.title, slug: a.slug, summary: a.summary, body: a.body, locale: a.locale, categoryId: a.category_id, publishedAt: a.published_at ? toIso(a.published_at) : null, translations: tr };
    });
  }

  async articleBodies(tx: Tx, ids: string[]): Promise<Map<string, { id: string; title: string; slug: string | null; body: string }>> {
    if (!ids.length) return new Map();
    const list = await rows<{ id: string; title: string; slug: string | null; body: string }>(tx, sql`select id, title, slug, body from knowledge_article where id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`);
    return new Map(list.map((a) => [a.id, a]));
  }
}
