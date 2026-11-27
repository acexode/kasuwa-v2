import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { getRequestContext } from '../../core/request-context/request-context';
import { TenantRoute } from '../common/foundation';
import { CommentsService, type CommentInput } from './comments.service';
import { MentionsService } from './mentions.service';
import { NotesService, TargetSchema, type NoteInput } from './notes.service';
import { TasksService, type TaskInput } from './tasks.service';

const target = (object?: string, id?: string) => TargetSchema.parse({ object, id });

@Controller('notes')
@TenantRoute()
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  async list(@Query('object') object?: string, @Query('id') id?: string, @Query('q') q?: string) {
    const ctx = getRequestContext();
    return { data: q ? await this.notes.search(ctx, q) : await this.notes.listForTarget(ctx, target(object, id)) };
  }
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.notes.get(getRequestContext(), id) };
  }
  @Post()
  async create(@Body() body: NoteInput) {
    return { data: await this.notes.create(getRequestContext(), body) };
  }
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: { title?: string; body?: Record<string, unknown> }) {
    return { data: await this.notes.update(getRequestContext(), id, body) };
  }
  @Post(':id/targets')
  @HttpCode(204)
  async addTarget(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.notes.addTarget(getRequestContext(), id, TargetSchema.parse(body));
  }
  @Delete(':id/targets')
  @HttpCode(204)
  async removeTarget(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.notes.removeTarget(getRequestContext(), id, TargetSchema.parse(body));
  }
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.notes.remove(getRequestContext(), id);
  }
}

@Controller('tasks')
@TenantRoute()
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get('mine')
  async mine(@Query('includeDone') includeDone?: string) {
    return { data: await this.tasks.myTasks(getRequestContext(), { includeDone: includeDone === 'true' }) };
  }
  @Get()
  async list(@Query('object') object?: string, @Query('id') id?: string, @Query('assigneeId') assigneeId?: string, @Query('status') status?: string) {
    return { data: await this.tasks.list(getRequestContext(), { assigneeId, status, target: object && id ? target(object, id) : undefined }) };
  }
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.tasks.get(getRequestContext(), id) };
  }
  @Post()
  async create(@Body() body: TaskInput) {
    return { data: await this.tasks.create(getRequestContext(), body) };
  }
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<TaskInput>) {
    return { data: await this.tasks.update(getRequestContext(), id, body) };
  }
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.tasks.remove(getRequestContext(), id);
  }
}

@Controller('comments')
@TenantRoute()
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get()
  async list(@Query('object') object?: string, @Query('id') id?: string) {
    return { data: await this.comments.list(getRequestContext(), target(object, id)) };
  }
  @Post()
  async create(@Body() body: CommentInput) {
    return { data: await this.comments.create(getRequestContext(), body) };
  }
  @Patch(':id')
  async edit(@Param('id', ParseUUIDPipe) id: string, @Body() body: { body: Record<string, unknown> }) {
    return { data: await this.comments.edit(getRequestContext(), id, body.body) };
  }
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.comments.remove(getRequestContext(), id);
  }
}

@Controller('members')
@TenantRoute()
export class MembersController {
  constructor(private readonly mentions: MentionsService) {}

  /**
   * Mentionable / assignable members. Note `GET /members` itself is served by the admin members list in the security
   * module (flag-gated), so the name-resolving lookup used by pickers and chips lives at `/members/directory`.
   */
  @Get('directory')
  async directory(@Query('q') q?: string, @Query('limit') limit?: string, @Query('ids') ids?: string) {
    return { data: await this.mentions.listMembers(getRequestContext(), q ?? '', limit ? Number(limit) : 20, ids !== undefined ? ids.split(',').filter(Boolean) : undefined) };
  }
}
