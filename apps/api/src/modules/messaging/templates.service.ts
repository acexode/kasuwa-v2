import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { renderMergeFields, type MergeContext } from './merge-fields';

export type EmailTemplate = { id: string; name: string; subject: string; body_html: string; owner_member_id: string | null };
export type EmailSnippet = { id: string; shortcut: string; body_html: string; owner_member_id: string | null };

/** 1:1 templates and snippets. `shared: true` makes them tenant-wide; otherwise they belong to the member. */
@Injectable()
export class TemplatesService {
  constructor(private readonly db: DbService) {}

  listTemplates(ctx: RequestContext): Promise<EmailTemplate[]> {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<EmailTemplate>(tx, sql`select id, name, subject, body_html, owner_member_id from email_template where tenant_id = ${ctx.tenantId} and (owner_member_id is null or owner_member_id = ${ctx.memberId}) order by name`),
    );
  }

  createTemplate(ctx: RequestContext, i: { name: string; subject: string; bodyHtml: string; shared?: boolean }): Promise<EmailTemplate> {
    return this.db.withTenantTx(ctx, async (tx) =>
      (await row<EmailTemplate>(tx, sql`insert into email_template (tenant_id, owner_member_id, name, subject, body_html)
        values (${ctx.tenantId}, ${i.shared ? null : ctx.memberId}, ${i.name}, ${i.subject}, ${i.bodyHtml}) returning id, name, subject, body_html, owner_member_id`))!,
    );
  }

  async updateTemplate(ctx: RequestContext, id: string, i: Partial<{ name: string; subject: string; bodyHtml: string }>): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update email_template set name = coalesce(${i.name ?? null}, name), subject = coalesce(${i.subject ?? null}, subject), body_html = coalesce(${i.bodyHtml ?? null}, body_html), updated_at = now()
        where id = ${id} and tenant_id = ${ctx.tenantId} and (owner_member_id is null or owner_member_id = ${ctx.memberId})`),
    );
  }

  async deleteTemplate(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from email_template where id = ${id} and tenant_id = ${ctx.tenantId} and (owner_member_id is null or owner_member_id = ${ctx.memberId})`));
  }

  /** Renders a template for a record's merge context (subject plain, body HTML-escaped values). */
  async render(ctx: RequestContext, id: string, mergeContext: MergeContext): Promise<{ subject: string; html: string }> {
    const t = await this.db.withTenantTx(ctx, (tx) => row<EmailTemplate>(tx, sql`select id, name, subject, body_html, owner_member_id from email_template where id = ${id} and tenant_id = ${ctx.tenantId}`));
    if (!t) throw new Error('Template not found');
    return { subject: renderMergeFields(t.subject, mergeContext), html: renderMergeFields(t.body_html, mergeContext, { html: true }) };
  }

  listSnippets(ctx: RequestContext): Promise<EmailSnippet[]> {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<EmailSnippet>(tx, sql`select id, shortcut, body_html, owner_member_id from email_snippet where tenant_id = ${ctx.tenantId} and (owner_member_id is null or owner_member_id = ${ctx.memberId}) order by shortcut`),
    );
  }

  createSnippet(ctx: RequestContext, i: { shortcut: string; bodyHtml: string; shared?: boolean }): Promise<EmailSnippet> {
    return this.db.withTenantTx(ctx, async (tx) =>
      (await row<EmailSnippet>(tx, sql`insert into email_snippet (tenant_id, owner_member_id, shortcut, body_html) values (${ctx.tenantId}, ${i.shared ? null : ctx.memberId}, ${i.shortcut}, ${i.bodyHtml}) returning id, shortcut, body_html, owner_member_id`))!,
    );
  }
}
