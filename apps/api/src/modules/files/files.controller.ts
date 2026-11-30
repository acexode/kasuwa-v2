import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { getRequestContext } from '../../core/request-context/request-context';
import { TenantRoute } from '../common/foundation';
import { FilesService } from './files.service';

const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

async function readBody(req: Request, limit: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > limit) throw new Error('Chunk too large');
    parts.push(c as Buffer);
  }
  return Buffer.concat(parts);
}

/**
 * Resumable upload protocol (tus-like, JSON control plane):
 *  POST /uploads                       { name, mimeType, size, target? } -> session
 *  PUT  /uploads/:id  (Upload-Offset)  raw chunk body -> session (received); 409 + `received` on offset mismatch
 *  GET  /uploads/:id                   -> session (use `received` to resume)
 *  DELETE /uploads/:id                 abort
 */
@Controller()
@TenantRoute()
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('uploads')
  async start(@Body() body: { name: string; mimeType: string; size: number; target?: { object: string; id: string } }) {
    return { data: await this.files.startUpload(getRequestContext(), body) };
  }

  @Get('uploads/:id')
  async session(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.files.getSession(getRequestContext(), id) };
  }

  @Put('uploads/:id')
  async chunk(@Param('id', ParseUUIDPipe) id: string, @Headers('upload-offset') offset: string, @Req() req: Request) {
    const data = await readBody(req, MAX_CHUNK_BYTES);
    return { data: await this.files.appendChunk(getRequestContext(), id, Number(offset ?? 0), data) };
  }

  @Delete('uploads/:id')
  @HttpCode(204)
  async abort(@Param('id', ParseUUIDPipe) id: string) {
    await this.files.abort(getRequestContext(), id);
  }

  @Get('files')
  async list(@Query('object') object: string, @Query('id', ParseUUIDPipe) id: string) {
    return { data: await this.files.listForTarget(getRequestContext(), { object, id }) };
  }

  @Get('files/:id/download-url')
  async downloadUrl(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.files.downloadUrl(getRequestContext(), id) };
  }

  @Delete('files/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.files.remove(getRequestContext(), id);
  }
}

/** Public (token-authorised) download route: must be mounted WITHOUT the tenant guard. */
@Controller('files/download')
export class FileDownloadController {
  constructor(private readonly files: FilesService) {}

  @Get(':token')
  async download(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const f = await this.files.openDownload(token);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Length', String(f.size));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=60');
    f.stream.pipe(res);
  }
}

/** Public, stable URL for images inside knowledge articles (the help centre and the answer bot render them). */
@Controller('knowledge-images')
export class ArticleImageController {
  constructor(private readonly files: FilesService) {}

  @Get(':tenantId/:fileId')
  async image(@Param('tenantId', ParseUUIDPipe) tenantId: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response): Promise<void> {
    const f = await this.files.openArticleImage(tenantId, fileId);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Length', String(f.size));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    f.stream.pipe(res);
  }
}
