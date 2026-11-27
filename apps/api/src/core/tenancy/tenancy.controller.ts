import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { PermissionFlag, uuidv7 } from '@kasuwa/shared';
import { badRequest } from '../http/problem';
import { AuthService } from '../auth/auth.service';
import type { AuthPrincipal } from '../auth/auth-strategy';
import { AuthenticatedRoute, Ctx, Principal, TenantRoute } from '../auth/guards';
import { DbService, row, rows } from '../db/db.service';
import { PermissionService } from '../permissions/permission.service';
import type { RequestContext } from '../request-context/request-context';

@ApiTags('tenancy')
@Controller()
export class TenancyController {
  constructor(
    private readonly dbs: DbService,
    private readonly auth: AuthService,
    private readonly permissions: PermissionService,
  ) {}

  @Post('tenants')
  @AuthenticatedRoute()
  @ApiOperation({ summary: 'Create an additional tenant for the signed-in user (they become its Admin)' })
  async create(@Principal() principal: AuthPrincipal, @Body() body: unknown) {
    const t = await this.auth.createTenantFor(principal.userId, body);
    return { data: { id: t.tenantId, slug: t.slug } };
  }

  @Get('tenant/object-access')
  @TenantRoute()
  @ApiOperation({ summary: "The caller's read/create/update/softDelete/destroy access per object" })
  async objectAccess(@Ctx() ctx: RequestContext) {
    return { data: await this.permissions.accessMap(ctx) };
  }

  @Get('tenant')
  @TenantRoute()
  @ApiOperation({ summary: 'The current tenant and the caller\'s access' })
  async current(@Ctx() ctx: RequestContext) {
    const t = await row<Record<string, unknown>>(this.dbs.db, sql`select id, slug, name, region, default_locale, default_currency, default_time_zone, status, settings from tenant where id = ${ctx.tenantId}`);
    return {
      data: {
        ...t,
        me: { memberId: ctx.memberId, roleIds: ctx.roleIds, programmeIds: ctx.programmeIds, permissionFlags: [...ctx.permissionFlags] },
      },
    };
  }

  @Get('programmes')
  @TenantRoute()
  @ApiOperation({ summary: 'Programmes visible to the caller' })
  async programmes(@Ctx() ctx: RequestContext) {
    const data = await this.dbs.withTenantTx(ctx, (tx) =>
      rows(tx, sql`select id, business_unit_id as "businessUnitId", name, slug, is_default as "isDefault" from programme order by is_default desc, name`),
    );
    return { data };
  }

  @Post('programmes')
  @TenantRoute()
  @ApiOperation({ summary: 'Create a programme (requires WORKSPACE flag)' })
  async createProgramme(@Ctx() ctx: RequestContext, @Body() body: { name?: string; slug?: string }) {
    this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    const name = String(body?.name ?? '').trim();
    if (name.length < 2) throw badRequest('name is required', [{ field: 'name', message: 'At least 2 characters' }]);
    const slug = (body?.slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).slice(0, 40);
    const id = uuidv7();
    await this.dbs.withTenantTx({ ...ctx, programmeIds: '*' }, async (tx) => {
      const bu = await row<{ id: string }>(tx, sql`select id from business_unit where is_default limit 1`);
      await tx.execute(sql`insert into programme (id, tenant_id, business_unit_id, name, slug) values (${id}, ${ctx.tenantId}, ${bu!.id}, ${name}, ${slug})`);
    });
    return { data: { id, name, slug } };
  }
}
