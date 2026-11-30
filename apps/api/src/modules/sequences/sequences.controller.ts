import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { SequenceEnrolInput, SequencesService } from './sequences.service';

/** Sequence CRUD is the generic records API (`/records/sequence`). Routes here add activation, enrolment and the rep's task list. */
@ApiTags('sequences')
@Controller('sequences')
export class SequencesController {
  constructor(private readonly svc: SequencesService, private readonly permissions: PermissionService) {}

  // Declared before `:id` routes so the literal path wins.
  @Get('my-tasks')
  @TenantRoute()
  async myTasks(@Ctx() ctx: RequestContext, @Query('status') status?: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    return { data: await this.svc.myTasks(ctx, status === 'done' ? 'done' : 'open') };
  }

  @Post('tasks/:taskId/complete')
  @TenantRoute()
  async completeTask(@Ctx() ctx: RequestContext, @Param('taskId', ParseUUIDPipe) taskId: string, @Body() body: unknown) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    const b = parse(z.object({ outcome: z.enum(['done', 'skipped']).default('done') }), body ?? {});
    await this.svc.completeTask(ctx, taskId, b.outcome);
    return { data: { ok: true } };
  }

  @Post('enrolments/:enrolmentId/stop')
  @TenantRoute()
  async stop(@Ctx() ctx: RequestContext, @Param('enrolmentId', ParseUUIDPipe) enrolmentId: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'update');
    await this.svc.stopEnrolment(ctx, enrolmentId);
    return { data: { ok: true } };
  }

  @Post(':id/activate')
  @TenantRoute()
  async activate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'update');
    return { data: await this.svc.activate(ctx, id) };
  }

  @Post(':id/pause')
  @TenantRoute()
  async pause(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'update');
    return { data: await this.svc.pause(ctx, id) };
  }

  @Post(':id/enrol')
  @TenantRoute()
  async enrol(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    await this.permissions.assertObject(ctx, 'person', 'read');
    return { data: await this.svc.enrol(ctx, id, parse(SequenceEnrolInput, body)) };
  }

  @Get(':id/enrolments')
  @TenantRoute()
  async enrolments(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('status') status?: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    return { data: await this.svc.enrolments(ctx, id, status) };
  }

  @Get(':id/stats')
  @TenantRoute()
  async stats(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'sequence', 'read');
    return { data: await this.svc.stats(ctx, id) };
  }
}
