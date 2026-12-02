import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { CertificateService } from './certificate.service';
import { FieldEncryptionAdminService } from './field-encryption-admin.service';
import { KeyRotationService } from './key-rotation.service';
import { LegalHoldService } from './legal-hold.service';
import { RegistersService, TRANSFER_MECHANISMS } from './registers.service';
import { RetentionService } from './retention.service';

const Uuid = z.string().uuid();
const HoldBody = z.object({
  name: z.string().min(1).max(200), scopeType: z.enum(['RECORD', 'PERSON', 'PROGRAMME']), targetObject: z.string().optional(),
  targetId: Uuid.optional(), programmeId: Uuid.optional(), reason: z.string().max(2000).optional(),
});
const ReleaseBody = z.object({ reason: z.string().min(1).max(2000) });
const RunBody = z.object({ dryRun: z.boolean().default(true) });
const EncryptBody = z.object({ encrypted: z.boolean() });
const Cats = z.array(z.string().max(100)).max(50).optional();
const TransferBody = z.object({
  id: Uuid.optional(), destinationCountry: z.string().min(2).max(100), recipient: z.string().min(1).max(200), dataCategories: Cats,
  purpose: z.string().max(1000).optional(), mechanism: z.enum(TRANSFER_MECHANISMS).optional(), safeguards: z.string().max(2000).nullable().optional(), status: z.enum(['ACTIVE', 'RETIRED']).optional(),
});
const SubBody = z.object({
  id: Uuid.optional(), name: z.string().min(1).max(200), purpose: z.string().max(1000).optional(), country: z.string().max(100).optional(), dataCategories: Cats,
  dpaSigned: z.boolean().optional(), status: z.enum(['ACTIVE', 'RETIRED']).optional(),
});
const DpiaBody = z.object({ id: Uuid.optional(), title: z.string().min(1).max(200), template: z.string().optional(), status: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED']).optional(), answers: z.record(z.string(), z.unknown()).optional() });
const DpaBody = z.object({ template: z.enum(['NDPA', 'POPIA', 'KENYA_DPA']), controller: z.string().min(1).max(200), processor: z.string().min(1).max(200) });
const AcceptBody = z.object({ name: z.string().min(1).max(200), bodyHash: z.string().length(64) });

@ApiTags('compliance')
@Controller('compliance')
@TenantRoute()
export class ComplianceController {
  constructor(
    private readonly permissions: PermissionService,
    private readonly holds: LegalHoldService,
    private readonly retention: RetentionService,
    private readonly certs: CertificateService,
    private readonly encryption: FieldEncryptionAdminService,
    private readonly rotation: KeyRotationService,
    private readonly registers: RegistersService,
  ) {}

  private admin(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.COMPLIANCE_ADMIN);
  }
  private holdAdmin(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.LEGAL_HOLD_MANAGE);
  }

  // ---- legal holds -------------------------------------------------------------

  @Post('legal-holds')
  @ApiOperation({ summary: 'Place a legal hold on a record, person or programme' })
  async placeHold(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.holdAdmin(ctx);
    return { data: await this.holds.place(ctx, parse(HoldBody, body)) };
  }

  @Post('legal-holds/:id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Release a legal hold (a reason is required)' })
  async releaseHold(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.holdAdmin(ctx);
    return { data: await this.holds.release(ctx, id, parse(ReleaseBody, body).reason) };
  }

  @Get('legal-holds/:id/events')
  @ApiOperation({ summary: 'Audit trail of a legal hold (placed, released, blocked deletions)' })
  async holdEvents(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.holdAdmin(ctx);
    return { data: await this.holds.events(ctx, id) };
  }

  // ---- retention ---------------------------------------------------------------

  @Post('retention/policies/:id/run')
  @HttpCode(200)
  @ApiOperation({ summary: 'Preview (dryRun, the default) or execute a retention policy' })
  async runPolicy(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.retention.execute(ctx, id, { dryRun: parse(RunBody, body ?? {}).dryRun }) };
  }

  @Post('retention/run-due')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run the nightly retention job now for every tenant that has not run today' })
  async runDue(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: { policiesRun: await this.retention.runDue() } };
  }

  // ---- certificates ------------------------------------------------------------

  @Get('certificates')
  @ApiOperation({ summary: 'Purge and erasure certificates' })
  async certificates(@Ctx() ctx: RequestContext, @Query('kind') kind?: string) {
    this.admin(ctx);
    return { data: await this.certs.list(ctx, kind) };
  }

  @Get('certificates/:id')
  @ApiOperation({ summary: 'One certificate with its signature verification result' })
  async certificate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(ctx);
    return { data: await this.certs.get(ctx, id) };
  }

  // ---- field encryption ----------------------------------------------------------

  @Get('encrypted-fields')
  @ApiOperation({ summary: 'Fields that can be encrypted and whether they are' })
  async encryptedFields(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.encryption.list(ctx) };
  }

  @Put('encrypted-fields/:object/:field')
  @ApiOperation({ summary: 'Mark a TEXT, EMAILS or PHONES field encrypted (or not); existing values are re-written' })
  async setEncrypted(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('field') field: string, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.encryption.setEncrypted(ctx, object, field, parse(EncryptBody, body).encrypted) };
  }

  @Get('key-rotation')
  @ApiOperation({ summary: 'Data key version, last change and the newest rotation with its progress' })
  async keyRotation(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.rotation.status(ctx) };
  }

  @Post('key-rotation')
  @HttpCode(202)
  @ApiOperation({ summary: 'Rotate the data key: new writes use it at once; stored values are re-encrypted in the background' })
  async rotateKey(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.rotation.start(ctx) };
  }

  // ---- registers -----------------------------------------------------------------

  @Get('registers/transfers')
  async transfers(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.registers.listTransfers(ctx) };
  }
  @Put('registers/transfers')
  async saveTransfer(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.registers.saveTransfer(ctx, parse(TransferBody, body)) };
  }
  @Delete('registers/transfers/:id')
  @HttpCode(204)
  async deleteTransfer(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(ctx);
    await this.registers.deleteTransfer(ctx, id);
  }

  @Get('registers/sub-processors')
  async subProcessors(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.registers.listSubProcessors(ctx) };
  }
  @Put('registers/sub-processors')
  async saveSub(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.registers.saveSubProcessor(ctx, parse(SubBody, body)) };
  }
  @Delete('registers/sub-processors/:id')
  @HttpCode(204)
  async deleteSub(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.admin(ctx);
    await this.registers.deleteSubProcessor(ctx, id);
  }

  @Get('registers/dpia-templates')
  dpiaTemplates() {
    return { data: this.registers.dpiaTemplates() };
  }
  @Get('registers/dpias')
  async dpias(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.registers.listDpias(ctx) };
  }
  @Put('registers/dpias')
  async saveDpia(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.registers.saveDpia(ctx, parse(DpiaBody, body)) };
  }

  @Get('registers/dpa-templates')
  dpaTemplates() {
    return { data: this.registers.dpaTemplates() };
  }
  @Get('registers/dpas')
  async dpas(@Ctx() ctx: RequestContext) {
    this.admin(ctx);
    return { data: await this.registers.listDpas(ctx) };
  }
  @Post('registers/dpas')
  @ApiOperation({ summary: 'Generate a DPA from the NDPA, POPIA or Kenya DPA template' })
  async generateDpa(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.admin(ctx);
    return { data: await this.registers.generateDpa(ctx, parse(DpaBody, body)) };
  }
  @Post('registers/dpas/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Click-through acceptance of a generated DPA' })
  async acceptDpa(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: Request) {
    this.admin(ctx);
    return { data: await this.registers.acceptDpa(ctx, id, { ...parse(AcceptBody, body), ip: req.ip }) };
  }
}
