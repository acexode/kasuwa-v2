import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { checkSpam, Design, htmlToText, LeafBlock, renderDesign, sanitizeEmailHtml, starterTemplates, type SpamReport } from '@kasuwa/shared';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';

export const TemplateInput = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(300).optional(),
  category: z.string().max(40).default('custom'),
  subject: z.string().max(300).default(''),
  preheader: z.string().max(200).default(''),
  /** The designer document; omit for a template made from raw HTML. */
  design: z.unknown().optional(),
  bodyHtml: z.string().max(500_000).optional(),
});

export const SavedBlockInput = z.object({ name: z.string().trim().min(1).max(120), block: z.unknown() });

export type TemplateSummary = { id: string; name: string; description: string | null; category: string; subject: string; preheader: string; starter: boolean; hasDesign: boolean };

/** The template gallery (built-in starters plus the workspace's own), the saved-blocks library, and the stateless helpers the designer calls. */
@Injectable()
export class EmailDesignService {
  constructor(private readonly db: DbService) {}

  async listTemplates(ctx: RequestContext): Promise<TemplateSummary[]> {
    const mine = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; name: string; description: string | null; category: string; subject: string; preheader: string; has_design: boolean }>(tx,
      sql`select id, name, description, category, subject, preheader, design is not null as has_design from email_design_template where tenant_id = ${ctx.tenantId} order by created_at desc`));
    const starters = starterTemplates().map((t) => ({ id: `starter:${t.id}`, name: t.name, description: t.description, category: t.category, subject: t.subject, preheader: t.preheader, starter: true, hasDesign: true }));
    return [...mine.map((t) => ({ id: t.id, name: t.name, description: t.description, category: t.category, subject: t.subject, preheader: t.preheader, starter: false, hasDesign: t.has_design })), ...starters];
  }

  /** One template with its content, starter or workspace. */
  async getTemplate(ctx: RequestContext, id: string): Promise<TemplateSummary & { design: Design | null; bodyHtml: string }> {
    if (id.startsWith('starter:')) {
      const t = starterTemplates().find((x) => `starter:${x.id}` === id);
      if (!t) throw notFound('Template not found');
      return { id, name: t.name, description: t.description, category: t.category, subject: t.subject, preheader: t.preheader, starter: true, hasDesign: true, design: t.design, bodyHtml: renderDesign(t.design) };
    }
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; name: string; description: string | null; category: string; subject: string; preheader: string; design: Design | null; body_html: string }>(tx, sql`select id, name, description, category, subject, preheader, design, body_html from email_design_template where id = ${id} and tenant_id = ${ctx.tenantId}`));
    if (!r) throw notFound('Template not found');
    return { id: r.id, name: r.name, description: r.description, category: r.category, subject: r.subject, preheader: r.preheader, starter: false, hasDesign: !!r.design, design: r.design, bodyHtml: r.body_html };
  }

  async saveTemplate(ctx: RequestContext, body: unknown): Promise<{ id: string }> {
    const b = parse(TemplateInput, body);
    let design: Design | null = null;
    let html: string;
    if (b.design !== undefined && b.design !== null) {
      const d = Design.safeParse(b.design);
      if (!d.success) throw badRequest('The email design is not valid', d.error.issues.map((x) => ({ field: `design.${x.path.join('.')}`, message: x.message })));
      design = d.data;
      html = renderDesign(d.data);
    } else {
      if (!b.bodyHtml?.trim()) throw badRequest('Nothing to save', [{ field: 'bodyHtml', message: 'required' }]);
      html = sanitizeEmailHtml(b.bodyHtml);
    }
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string }>(tx, sql`insert into email_design_template (tenant_id, name, description, category, subject, preheader, design, body_html, created_by)
      values (${ctx.tenantId}, ${b.name}, ${b.description ?? null}, ${b.category}, ${b.subject}, ${b.preheader}, ${design ? JSON.stringify(design) : null}::jsonb, ${html}, ${ctx.memberId ?? null}) returning id`))!);
  }

  async deleteTemplate(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from email_design_template where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }

  listBlocks(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows<{ id: string; name: string; block: unknown }>(tx, sql`select id, name, block from email_saved_block where tenant_id = ${ctx.tenantId} order by name`));
  }

  async saveBlock(ctx: RequestContext, body: unknown): Promise<{ id: string }> {
    const b = parse(SavedBlockInput, body);
    // Blocks are validated with the same schema the designer uses; a columns block is allowed too.
    const leaf = z.union([LeafBlock, z.object({ type: z.literal('columns') }).passthrough()]).safeParse(b.block);
    if (!leaf.success) throw badRequest('The block is not valid', [{ field: 'block', message: 'invalid' }]);
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ id: string }>(tx, sql`insert into email_saved_block (tenant_id, name, block, created_by) values (${ctx.tenantId}, ${b.name}, ${JSON.stringify(b.block)}::jsonb, ${ctx.memberId ?? null}) returning id`))!);
  }

  async deleteBlock(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from email_saved_block where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }

  // Stateless helpers ----------------------------------------------------------------------------------------------------------

  /** Design to email-safe HTML (the code view and the live preview). */
  render(body: unknown): { html: string; text: string } {
    const b = parse(z.object({ design: z.unknown(), preheader: z.string().max(200).optional() }), body);
    const d = Design.safeParse(b.design);
    if (!d.success) throw badRequest('The email design is not valid', d.error.issues.map((x) => ({ field: `design.${x.path.join('.')}`, message: x.message })));
    const html = renderDesign(d.data, { preheader: b.preheader });
    return { html, text: htmlToText(html) };
  }

  /** Cleans pasted HTML for code mode and tells the author what was removed. */
  importHtml(body: unknown): { html: string; removed: string[]; text: string } {
    const b = parse(z.object({ html: z.string().min(1).max(500_000) }), body);
    const html = sanitizeEmailHtml(b.html);
    const removed: string[] = [];
    if (/<script\b/i.test(b.html)) removed.push('scripts');
    if (/<(form|input)\b/i.test(b.html)) removed.push('forms');
    if (/<(iframe|object|embed)\b/i.test(b.html)) removed.push('embedded content');
    if (/\son[a-z]+\s*=/i.test(b.html)) removed.push('event handlers');
    if (/(href|src)\s*=\s*["']\s*javascript:/i.test(b.html)) removed.push('javascript: links');
    return { html, removed, text: htmlToText(html) };
  }

  spamCheck(body: unknown): SpamReport {
    const b = parse(z.object({ subject: z.string().max(998).default(''), bodyHtml: z.string().max(500_000).optional(), design: z.unknown().optional(), preheader: z.string().max(200).optional(), plainText: z.string().max(200_000).optional() }), body);
    let html = b.bodyHtml ?? '';
    if (b.design !== undefined && b.design !== null) {
      const d = Design.safeParse(b.design);
      if (!d.success) throw badRequest('The email design is not valid', [{ field: 'design', message: 'invalid' }]);
      html = renderDesign(d.data, { preheader: b.preheader });
    }
    return checkSpam({ subject: b.subject, html, text: b.plainText, preheader: b.preheader });
  }
}
