import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService, rows } from '../../core/db/db.service';
import { badRequest, parse } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DefsService } from './defs.service';
import { ExportService } from './export.service';
import { IndexInput, ObjectIndexService } from './indexes.service';
import { ManyToManyService } from './many-to-many.service';
import { OptionsService } from './options.service';
import { RECORD_TYPE_FIELD, RecordTypesService } from './record-types.service';
import { TranslationDraftService } from './translation-draft.service';
import { TRANSLATION_ENTITIES, TranslationsService } from './translations.service';

const Hex = z.string().min(1).max(100);
const OptionBody = z.object({ value: Hex, label: z.string().min(1).max(200), color: z.string().max(32).optional(), probability: z.number().min(0).max(100).optional() });
const OptionPatch = z.object({
  label: z.string().min(1).max(200).optional(), color: z.string().max(32).optional(),
  probability: z.number().min(0).max(100).optional(), newValue: Hex.optional(),
});
const RecordTypeBody = z.object({
  apiName: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), label: z.string().min(1).max(200), description: z.string().max(500).nullish(),
  isDefault: z.boolean().optional(), isActive: z.boolean().optional(), picklistValues: z.record(z.string(), z.array(z.string())).optional(),
});
const Entry = z.object({ entityType: z.enum(TRANSLATION_ENTITIES), entityId: z.string().min(1), key: z.string().min(1).max(50), value: z.string().max(1000) });
const Locale = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);

/** Option management, record types, translations, many-to-many links, workspace export, auto-number, NG reference data. */
@ApiTags('data-model')
@Controller()
@TenantRoute()
export class AdvancedController {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly options: OptionsService,
    private readonly recordTypes: RecordTypesService,
    private readonly translations: TranslationsService,
    private readonly translationDrafts: TranslationDraftService,
    private readonly m2m: ManyToManyService,
    private readonly exporter: ExportService,
    private readonly metadata: MetadataService,
    private readonly permissions: PermissionService,
    private readonly indexes: ObjectIndexService,
  ) {}

  private admin(ctx: RequestContext) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
  }

  /** Runs `fn` with fresh defs and refreshes the metadata cache afterwards (option and field changes). */
  private async mutate<T>(ctx: RequestContext, fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], defs: Awaited<ReturnType<DefsService['load']>>) => Promise<T>): Promise<T> {
    this.admin(ctx);
    const out = await this.dbs.withTenantTx(ctx, async (tx) => fn(tx, await this.defs.load(tx)));
    await this.metadata.invalidate(ctx.tenantId);
    return out;
  }

  // ---- select options ----------------------------------------------------------------------------

  @Post('metadata/fields/:fieldId/options')
  @ApiOperation({ summary: 'Add an option to a SELECT / MULTI_SELECT field' })
  async addOption(@Ctx() ctx: RequestContext, @Param('fieldId') fieldId: string, @Body() body: unknown) {
    const input = parse(OptionBody, body, 'Option');
    return { data: await this.mutate(ctx, (tx, defs) => this.options.add(tx, defs, fieldId, input)) };
  }

  @Patch('metadata/fields/:fieldId/options/:value')
  @ApiOperation({ summary: 'Rename, recolour or re-key an option (re-keying remaps stored values)' })
  async patchOption(@Ctx() ctx: RequestContext, @Param('fieldId') fieldId: string, @Param('value') value: string, @Body() body: unknown) {
    const patch = parse(OptionPatch, body, 'Option');
    return { data: await this.mutate(ctx, (tx, defs) => this.options.update(tx, defs, fieldId, value, patch)) };
  }

  @Put('metadata/fields/:fieldId/options-order')
  async reorder(@Ctx() ctx: RequestContext, @Param('fieldId') fieldId: string, @Body() body: unknown) {
    const { values } = parse(z.object({ values: z.array(Hex).min(1) }), body);
    return { data: await this.mutate(ctx, (tx, defs) => this.options.reorder(tx, defs, fieldId, values)) };
  }

  @Get('metadata/fields/:fieldId/options/:value/usage')
  async optionUsage(@Ctx() ctx: RequestContext, @Param('fieldId') fieldId: string, @Param('value') value: string) {
    return { data: { records: await this.dbs.withTenantTx(ctx, async (tx) => this.options.usage(tx, await this.defs.load(tx), fieldId, value)) } };
  }

  @Delete('metadata/fields/:fieldId/options/:value')
  @ApiOperation({ summary: 'Delete an option; `remapTo` moves records that used it' })
  async deleteOption(@Ctx() ctx: RequestContext, @Param('fieldId') fieldId: string, @Param('value') value: string, @Query('remapTo') remapTo?: string) {
    return { data: await this.mutate(ctx, (tx, defs) => this.options.remove(tx, defs, fieldId, value, remapTo || undefined)) };
  }

  // ---- custom indexes -----------------------------------------------------------------------------

  @Get('metadata/objects/:objectId/indexes')
  async listIndexes(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    this.admin(ctx);
    return { data: await this.indexes.list(ctx, objectId) };
  }

  @Post('metadata/objects/:objectId/indexes')
  async createIndex(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.indexes.create(ctx, objectId, parse(IndexInput, body)) };
  }

  @Delete('metadata/indexes/:id')
  @HttpCode(204)
  async deleteIndex(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    this.admin(ctx);
    await this.indexes.remove(ctx, id);
  }

  // ---- record types ---------------------------------------------------------------------------------

  @Get('metadata/objects/:objectId/record-types')
  async listTypes(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => (await this.defs.objectById(tx, objectId), this.recordTypes.list(tx, objectId))) };
  }

  @Post('metadata/objects/:objectId/record-types')
  async createType(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    const input = parse(RecordTypeBody, body, 'Record type');
    return {
      data: await this.mutate(ctx, async (tx, defs) => {
        const object = defs.byId.get(objectId);
        if (!object) throw badRequest('Unknown object');
        // First record type: make sure the object has a field to store the type in.
        if (!object.field(RECORD_TYPE_FIELD)) {
          await this.metadata.createField(ctx, objectId, { apiName: RECORD_TYPE_FIELD, label: 'Record type', type: 'TEXT' });
        }
        return this.recordTypes.create(tx, ctx.tenantId, object, input);
      }),
    };
  }

  @Patch('metadata/objects/:objectId/record-types/:id')
  async patchType(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Param('id') id: string, @Body() body: unknown) {
    const patch = parse(RecordTypeBody.partial(), body, 'Record type');
    return { data: await this.mutate(ctx, async (tx, defs) => this.recordTypes.update(tx, defs.byId.get(objectId)!, id, patch)) };
  }

  @Delete('metadata/objects/:objectId/record-types/:id')
  @HttpCode(204)
  async deleteType(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Param('id') id: string) {
    await this.mutate(ctx, async (tx, defs) => this.recordTypes.remove(tx, defs.byId.get(objectId)!, id));
  }

  @Get('metadata/objects/:objectId/record-types/:id/picklists')
  @ApiOperation({ summary: 'Select options available to a record type' })
  async picklists(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Param('id') id: string) {
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        const { object } = await this.defs.objectById(tx, objectId);
        const type = (await this.recordTypes.list(tx, objectId)).find((t) => t.id === id);
        if (!type) throw badRequest('Unknown record type');
        return this.recordTypes.picklistsFor(object, type);
      }),
    };
  }

  // ---- translations ------------------------------------------------------------------------------------

  @Get('metadata/translations')
  async listTranslations(@Ctx() ctx: RequestContext, @Query('locale') locale?: string) {
    return { data: await this.dbs.withTenantTx(ctx, (tx) => this.translations.list(tx, locale)) };
  }

  @Put('metadata/translations')
  async putTranslations(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    const { locale, entries } = parse(z.object({ locale: Locale, entries: z.array(Entry).min(1).max(1000) }), body);
    return { data: { saved: await this.dbs.withTenantTx(ctx, (tx) => this.translations.put(tx, ctx.tenantId, locale, entries)) } };
  }

  /** AI drafts for labels, returned for review and not saved. Counts against the workspace's monthly AI limit. */
  @Post('metadata/translations/draft')
  @HttpCode(200)
  async draftTranslations(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    const { locale, items } = parse(z.object({ locale: Locale, items: z.array(z.object({ id: z.string().min(1).max(200), text: z.string().min(1).max(300) })).min(1).max(150) }), body);
    return { data: await this.translationDrafts.draft(ctx, locale, items) };
  }

  @Delete('metadata/translations')
  @HttpCode(204)
  async deleteTranslation(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    this.admin(ctx);
    const p = parse(z.object({ locale: Locale, entityType: z.enum(TRANSLATION_ENTITIES), entityId: z.string().min(1), key: z.string().optional() }), q);
    await this.dbs.withTenantTx(ctx, (tx) => this.translations.remove(tx, p.locale, p.entityType, p.entityId, p.key));
  }

  @Get('metadata/localized-objects')
  @ApiOperation({ summary: 'Objects with labels translated for ?locale= (defaults to the caller locale)' })
  async localized(@Ctx() ctx: RequestContext, @Query('locale') locale?: string) {
    const loc = locale ? parse(Locale, locale) : ctx.locale;
    const objects = (await this.metadata.listObjects(ctx)).filter((o) => o.isActive);
    const table = await this.dbs.withTenantTx(ctx, (tx) => this.translations.table(tx, loc));
    return { data: this.translations.localize(objects, table), locale: loc };
  }

  // ---- many-to-many --------------------------------------------------------------------------------------

  @Get('metadata/many-to-many')
  async listM2m(@Ctx() ctx: RequestContext) {
    return { data: await this.m2m.list(ctx) };
  }

  @Post('metadata/many-to-many')
  @ApiOperation({ summary: 'Create a native many-to-many between two objects (auto-creates the junction object)' })
  async createM2m(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    const input = parse(z.object({ source: z.string(), target: z.string(), junction: z.string().optional() }), body);
    return { data: await this.m2m.create(ctx, input) };
  }

  @Get('records/:object/:id/links/:junction')
  async relatedLinks(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Param('junction') junction: string) {
    const d = (await this.m2m.list(ctx)).find((x) => x.junction === junction);
    const side = d?.source === object ? 'source' : 'target';
    return { data: await this.m2m.related(ctx, junction, side, id) };
  }

  @Post('records/:object/:id/links/:junction/:otherId')
  @HttpCode(200)
  async link(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Param('junction') junction: string, @Param('otherId') otherId: string) {
    const d = (await this.m2m.list(ctx)).find((x) => x.junction === junction);
    const forward = d?.source === object;
    return { data: await this.m2m.link(ctx, junction, forward ? id : otherId, forward ? otherId : id) };
  }

  @Delete('records/:object/:id/links/:junction/:otherId')
  @HttpCode(204)
  async unlink(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Param('junction') junction: string, @Param('otherId') otherId: string) {
    const d = (await this.m2m.list(ctx)).find((x) => x.junction === junction);
    const forward = d?.source === object;
    await this.m2m.unlink(ctx, junction, forward ? id : otherId, forward ? otherId : id);
  }

  // ---- auto-number ------------------------------------------------------------------------------------------

  @Post('metadata/objects/:objectId/auto-number-fields')
  @ApiOperation({ summary: 'Create an auto-number field (prefix + zero-padded per-tenant sequence, assigned on create)' })
  async autoNumber(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    this.admin(ctx);
    const input = parse(
      z.object({
        apiName: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), label: z.string().min(1).max(200),
        prefix: z.string().max(20).default(''), padding: z.number().int().min(0).max(12).default(4), start: z.number().int().min(0).default(1),
      }),
      body,
    );
    const field = await this.metadata.createField(ctx, objectId, { apiName: input.apiName, label: input.label, type: 'TEXT', isUnique: true });
    const autoNumber = { prefix: input.prefix, padding: input.padding, start: input.start };
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update field_metadata set settings = settings || ${JSON.stringify({ autoNumber, readOnly: true })}::jsonb where id = ${field.id}`),
    );
    await this.metadata.invalidate(ctx.tenantId);
    return { data: { ...field, settings: { ...field.settings, autoNumber } } };
  }

  // ---- reference data ---------------------------------------------------------------------------------------

  @Get('reference/ng-locations')
  @ApiOperation({ summary: 'Nigerian states, or the LGAs of ?state=' })
  async ngLocations(@Ctx() ctx: RequestContext, @Query('state') state?: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<{ name: string }>(
        tx,
        state
          ? sql`select lga as name from ng_location where state = ${state} and lga <> '' order by lga`
          : sql`select state as name from ng_location where lga = '' order by state`,
      ),
    );
    return { data: r.map((x) => x.name) };
  }

  // ---- workspace export ----------------------------------------------------------------------------------------

  @Get('exports/workspace.zip')
  @ApiOperation({ summary: 'ZIP of per-object CSV files plus manifest.json' })
  async exportWorkspace(@Ctx() ctx: RequestContext, @Res() res: Response) {
    this.permissions.assertFlag(ctx, PermissionFlag.WORKSPACE);
    this.permissions.assertFlag(ctx, PermissionFlag.EXPORT_CSV);
    const { zip } = await this.exporter.build(ctx);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="kasuwa-export-${new Date().toISOString().slice(0, 10)}.zip"`);
    res.end(Buffer.from(zip));
  }
}
