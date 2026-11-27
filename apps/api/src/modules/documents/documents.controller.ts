import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { DbService } from '../../core/db/db.service';
import { FilesService } from '../files/files.service';
import { DocumentsService, GenerateSchema } from './documents.service';
import { LibraryService } from './library.service';
import { TemplateBodySchema } from './template';

const uuid = z.string().uuid();
const target = z.object({ object: z.string().min(1), id: uuid });

@ApiTags('documents')
@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly docs: DocumentsService,
    private readonly library: LibraryService,
    private readonly files: FilesService,
    private readonly dbs: DbService,
  ) {}

  @Get('templates/:id/fields')
  @TenantRoute()
  async fields(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    const t = await this.dbs.withTenantTx(ctx, (tx) => this.docs.loadTemplate(tx, ctx, parse(uuid, id)));
    return { data: { fields: this.docs.fields(t.body), targetObject: t.targetObject } };
  }

  @Post('templates/validate')
  @HttpCode(200)
  @TenantRoute()
  validate(@Body() body: unknown) {
    const b = parse(TemplateBodySchema, body);
    return { data: { fields: this.docs.fields(b), blocks: b.blocks.length } };
  }

  @Post('preview')
  @HttpCode(200)
  @TenantRoute()
  async preview(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.docs.preview(ctx, parse(GenerateSchema.omit({ format: true, folderId: true, fileName: true }), body)) };
  }

  @Post('generate')
  @TenantRoute()
  async generate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.docs.generate(ctx, parse(GenerateSchema, body)) };
  }

  /* ---- library ---- */

  @Get('library/folders')
  @TenantRoute()
  async folders(@Ctx() ctx: RequestContext) {
    return { data: await this.library.listFolders(ctx) };
  }

  @Post('library/folders')
  @TenantRoute()
  async createFolder(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.library.createFolder(ctx, parse(z.object({ name: z.string().trim().min(1).max(120), parentId: uuid.nullish() }), body)) };
  }

  @Patch('library/folders/:id')
  @TenantRoute()
  async renameFolder(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.library.renameFolder(ctx, parse(uuid, id), parse(z.object({ name: z.string().trim().min(1).max(120) }), body).name) };
  }

  @Delete('library/folders/:id')
  @HttpCode(204)
  @TenantRoute()
  async deleteFolder(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.library.deleteFolder(ctx, parse(uuid, id));
  }

  @Get('library/items')
  @TenantRoute()
  async items(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ folderId: uuid.optional(), root: z.enum(['true', 'false']).optional(), object: z.string().optional(), id: uuid.optional(), search: z.string().max(100).optional() }), q);
    return { data: await this.library.listItems(ctx, { folderId: p.folderId, root: p.root === 'true', search: p.search, target: p.object && p.id ? { object: p.object, id: p.id } : undefined }) };
  }

  /** Files an already-uploaded file (S4 upload API) in the library. */
  @Post('library/items')
  @TenantRoute()
  async addItem(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ fileId: uuid, folderId: uuid.nullish(), links: z.array(target).max(20).optional() }), body);
    const f = await this.files.getFile(ctx, b.fileId);
    for (const l of b.links ?? []) await this.docs.assertReadable(ctx, l.object, l.id);
    return { data: await this.library.addItem(ctx, { fileId: f.id, name: f.name, kind: 'UPLOAD', mimeType: f.mimeType, size: f.size, folderId: b.folderId ?? null, links: b.links }) };
  }

  @Get('library/items/:id')
  @TenantRoute()
  async item(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.library.getItem(ctx, parse(uuid, id)) };
  }

  @Get('library/items/:id/download')
  @TenantRoute()
  async download(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    const it = await this.library.getItem(ctx, parse(uuid, id));
    return { data: await this.files.downloadUrl(ctx, it.fileId) };
  }

  @Patch('library/items/:id')
  @TenantRoute()
  async move(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.library.moveItem(ctx, parse(uuid, id), parse(z.object({ folderId: uuid.nullable() }), body).folderId) };
  }

  @Delete('library/items/:id')
  @HttpCode(204)
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.library.deleteItem(ctx, parse(uuid, id));
  }

  @Post('library/items/:id/links')
  @HttpCode(204)
  @TenantRoute()
  async link(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const t = parse(target, body);
    await this.docs.assertReadable(ctx, t.object, t.id);
    await this.library.link(ctx, parse(uuid, id), t);
  }

  @Delete('library/items/:id/links')
  @HttpCode(204)
  @TenantRoute()
  async unlink(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query() q: Record<string, string>) {
    await this.library.unlink(ctx, parse(uuid, id), parse(target, q));
  }
}
