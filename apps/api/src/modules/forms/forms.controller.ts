import { Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService, row, rows } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { FormsService } from './forms.service';

/** Form and landing-page CRUD is the generic records API (`/records/marketingForm`, `/records/landingPage`). */
@ApiTags('forms')
@Controller('forms')
export class FormsController {
  constructor(private readonly svc: FormsService, private readonly permissions: PermissionService, private readonly db: DbService) {}

  @Post(':id/publish')
  @TenantRoute()
  async publish(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'marketingForm', 'update');
    return { data: await this.svc.publish(ctx, id) };
  }

  @Get(':id/submissions')
  @TenantRoute()
  async submissions(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('limit') limit?: string) {
    await this.permissions.assertObject(ctx, 'marketingForm', 'read');
    return {
      data: await this.db.withTenantTx(ctx, async (tx) => {
        if (!(await row(tx, sql`select 1 from marketing_form where id = ${id} and deleted_at is null`))) throw notFound('Form not found');
        return rows(tx, sql`select id, person_id as "personId", data, utm, consent, created_at as "createdAt" from form_submission where form_id = ${id} and tenant_id = ${ctx.tenantId} order by created_at desc limit ${Math.min(Number(limit) || 50, 200)}`);
      }),
    };
  }

  /** The two ways to put the form on a site: a script tag, or the hosted page. Both are public URLs. */
  @Get(':id/embed')
  @TenantRoute()
  async embed(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'marketingForm', 'read');
    const f = await this.db.withTenantTx(ctx, async (tx) => ({
      form: await row<{ slug: string; status: string }>(tx, sql`select slug, status from marketing_form where id = ${id} and deleted_at is null`),
      tenant: await row<{ slug: string }>(tx, sql`select slug from tenant where id = ${ctx.tenantId}`),
    }));
    if (!f.form) throw notFound('Form not found');
    const base = process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100';
    const path = `${base}/api/v1/public/forms/${f.tenant!.slug}/${f.form.slug}`;
    return { data: { published: f.form.status === 'published', scriptTag: `<script src="${path}/embed.js" async></script>`, hostedUrl: `${path}/page` } };
  }
}
