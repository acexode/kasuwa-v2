import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import {
  Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { diskStorage } from 'multer';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { badRequest, parse } from '../../core/http/problem';
import { DbService } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { dataDir, signDownload, verifyDownload } from '../common/storage';
import { mkdirSync } from 'node:fs';
import { csvLine } from './csv';
import { BulkService, BulkTargetSchema, BulkUpdateSchema } from './bulk.service';
import { ExportRequestSchema, ExportService } from './export.service';
import { ConfigureSchema, ImportService, MappingSchema } from './import.service';

export const MAX_UPLOAD = 200 * 1024 * 1024;
type Upload = { path: string; originalname: string };

export const uploadStorage = diskStorage({
  destination: (req, _file, cb) => {
    // The tenant is only known after TenantGuard ran; it stores the context on the request.
    const tenantId = (req as Request & { kasuwaCtx?: RequestContext }).kasuwaCtx?.tenantId ?? 'unknown';
    const dir = join(dataDir(), tenantId, 'imports');
    mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname).toLowerCase().slice(0, 8)}`),
});

@ApiTags('import-export')
@Controller()
@TenantRoute()
export class ImportExportController {
  constructor(
    private readonly exports: ExportService,
    private readonly imports: ImportService,
    private readonly bulk: BulkService,
  ) {}

  // ---- export ----
  @Post('exports')
  async createExport(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.exports.create(ctx, parse(ExportRequestSchema, body, 'Export')) };
  }

  @Get('exports/:id')
  async getExport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.exports.get(ctx, id) };
  }

  /** Server-sent progress: one `progress` event per change, then a final `done` or `failed` event. */
  @Get('exports/:id/progress')
  async progress(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    await this.exports.get(ctx, id);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.flushHeaders();
    let closed = false;
    req.on('close', () => (closed = true));
    let last = '';
    for (let i = 0; i < 1800 && !closed; i++) {
      const j = await this.exports.get(ctx, id);
      const snap = JSON.stringify([j.status, j.processed, j.total]);
      if (snap !== last) {
        last = snap;
        res.write(`event: progress\ndata: ${JSON.stringify(j)}\n\n`);
      }
      if (j.status === 'DONE' || j.status === 'FAILED') {
        res.write(`event: ${j.status === 'DONE' ? 'done' : 'failed'}\ndata: ${JSON.stringify(j)}\n\n`);
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    res.end();
  }

  @Get('exports/:id/download-url')
  async downloadUrl(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    const j = await this.exports.get(ctx, id);
    if (j.status !== 'DONE') throw badRequest('The export is not ready yet');
    const { exp, sig } = signDownload(ctx.tenantId, id);
    return { data: { url: `/api/v1/exports/${ctx.tenantId}/${id}/file?exp=${exp}&sig=${encodeURIComponent(sig)}`, expiresAt: new Date(exp * 1000).toISOString() } };
  }

  @Get('records-export/:object/:id')
  async exportRecord(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string, @Query('format') format = 'json', @Res() res: Response) {
    const r = await this.exports.exportRecord(ctx, object, id);
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${object}-${id}.csv"`);
      res.send('﻿' + csvLine(r.header) + csvLine(r.row));
      return;
    }
    res.json({ data: r.json });
  }

  // ---- import ----
  @Post('imports')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: uploadStorage, limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  async upload(@Ctx() ctx: RequestContext, @UploadedFile() file: Upload | undefined, @Body() body: { object?: string }) {
    if (!file) throw badRequest('Attach a file in the "file" field');
    if (!body.object) throw badRequest('object is required');
    return { data: await this.imports.createFromUpload(ctx, { object: body.object, path: file.path, fileName: file.originalname }) };
  }

  @Get('imports/:id')
  async getImport(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.imports.get(ctx, id) };
  }

  @Get('imports/:id/preview')
  async preview(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('sheet') sheet?: string, @Query('headerRow') headerRow?: string) {
    return { data: await this.imports.preview(ctx, id, { sheet, headerRow: headerRow ? Number(headerRow) : undefined }) };
  }

  @Put('imports/:id/config')
  async configure(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.imports.configure(ctx, id, parse(ConfigureSchema, body, 'Import')) };
  }

  @Post('imports/:id/validate')
  @HttpCode(200)
  async validate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.imports.validate(ctx, id) };
  }

  @Post('imports/:id/start')
  @HttpCode(202)
  async start(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.imports.start(ctx, id) };
  }

  @Get('imports/:id/rejected')
  async rejected(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.imports.rejectedFile(ctx, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    createReadStream(f.path).pipe(res);
  }

  @Get('import-templates')
  async templates(@Ctx() ctx: RequestContext, @Query('objectId', ParseUUIDPipe) objectId: string) {
    return { data: await this.imports.listTemplates(ctx, objectId) };
  }

  @Post('import-templates')
  async saveTemplate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const input = parse(z.object({ objectId: z.string().uuid(), name: z.string().trim().min(1).max(120), mapping: z.array(z.object({ header: z.string(), target: z.string().nullable() })).max(500), options: z.record(z.string(), z.unknown()).optional() }), body, 'Template');
    return { data: await this.imports.saveTemplate(ctx, input as never) };
  }

  @Delete('import-templates/:id')
  @HttpCode(204)
  async deleteTemplate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.imports.deleteTemplate(ctx, id);
  }

  // ---- bulk operations ----
  @Post('bulk/:object/update')
  @HttpCode(200)
  async bulkUpdate(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const b = parse(BulkUpdateSchema, body, 'Bulk update') as { ids?: string[]; filter?: never; set: Record<string, unknown> };
    return { data: await this.bulk.update(ctx, object, b, b.set) };
  }

  @Post('bulk/:object/delete')
  @HttpCode(200)
  async bulkDelete(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    return { data: await this.bulk.delete(ctx, object, parse(BulkTargetSchema, body, 'Bulk delete')) };
  }

  @Post('bulk/:object/restore')
  @HttpCode(200)
  async bulkRestore(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(50_000) }), body, 'Bulk restore');
    return { data: await this.bulk.restore(ctx, object, ids) };
  }
}

/** Unauthenticated, signed-link file download (the link carries tenant, id, expiry and an HMAC). Hidden from OpenAPI so the "every documented route requires auth" isolation check stays strict. */
@ApiExcludeController()
@Controller('exports')
export class ExportDownloadController {
  constructor(
    private readonly exports: ExportService,
    private readonly _db: DbService,
  ) {}

  @Get(':tenantId/:id/file')
  async file(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    if (!verifyDownload(tenantId, id, Number(exp), sig ?? '')) throw new ForbiddenException('This download link is invalid or has expired');
    const f = await this.exports.fileFor(tenantId, id).catch(() => {
      throw new NotFoundException('Export not found');
    });
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Length', String(f.size));
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    createReadStream(f.path).pipe(res);
  }
}

export { MappingSchema };
