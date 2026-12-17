import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../../core/auth/guards';
import { badRequest, parse } from '../../../core/http/problem';
import type { RequestContext } from '../../../core/request-context/request-context';
import { MAX_UPLOAD, uploadStorage } from '../import-export.controller';
import { SuppressionImportService } from './suppression-import.service';
import { ZohoMigrationService } from './zoho-migration.service';
import { listPresets } from './zoho-presets';

@ApiTags('migration')
@Controller()
@TenantRoute()
export class ZohoMigrationController {
  constructor(private readonly migration: ZohoMigrationService, private readonly suppression: SuppressionImportService) {}

  @Get('import-presets')
  presets(@Query('object') object?: string) {
    return { data: listPresets(object) };
  }

  @Post('imports/:id/apply-preset')
  async applyPreset(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.migration.applyPreset(ctx, id, parse(z.object({ presetId: z.string() }), body).presetId) };
  }

  @Post('imports/:id/validate-all')
  async validateAll(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.migration.validateAll(ctx, id) };
  }

  @Get('imports/:id/preflight')
  async preflight(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('presetId') presetId?: string) {
    return { data: await this.migration.preflight(ctx, id, presetId) };
  }

  @Post('import-suppression')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: uploadStorage, limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  async importSuppression(@Ctx() ctx: RequestContext, @UploadedFile() file: { path: string; originalname: string } | undefined, @Body() body: { kind?: string; listName?: string; emailColumn?: string }) {
    if (!file) throw badRequest('Attach a file in the "file" field');
    return { data: await this.suppression.import(ctx, { kind: body.kind ?? '', path: file.path, fileName: file.originalname, listName: body.listName, emailColumn: body.emailColumn }) };
  }

  @Get('import-suppression/history')
  async history(@Ctx() ctx: RequestContext) {
    return { data: await this.suppression.history(ctx) };
  }
}
