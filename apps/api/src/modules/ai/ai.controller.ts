import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { FilterSchema, PermissionFlag } from '@kasuwa/shared';
import { getRequestContext } from '../../core/request-context/request-context';
import { tenantRoute } from '../usage/route';
import { AgentService } from './agents/agent.service';
import { isValidCron } from './agents/cron';
import { AiAdminService, PROMPT_LOCALES } from './admin.service';
import { AiAssistService } from './assist.service';
import { ChatService } from './chat/chat.service';
import type { ChatEvent } from './chat/loop';
import { UsageService } from '../usage/usage.service';
import { AiGateway, isAiConfigured } from './gateway/gateway.service';
import { SkillService } from './skills/skill.service';

function ctxFor(flag: string = PermissionFlag.AI) {
  const ctx = getRequestContext();
  if (!ctx.permissionFlags.has(flag)) throw new ForbiddenException(`${flag} permission required`);
  return ctx;
}

/** Writes an async event stream as Server-Sent Events. Errors become an `error` event, never a hung response. */
async function sse(res: Response, gen: AsyncIterable<ChatEvent | { type: string }>): Promise<void> {
  res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  try {
    for await (const ev of gen) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  } catch (e) {
    res.write(`data: ${JSON.stringify({ type: 'error', message: e instanceof Error ? e.message : String(e) })}\n\n`);
  }
  res.write('data: {"type":"end"}\n\n');
  res.end();
}

const Mention = z.object({ object: z.string(), id: z.string().uuid() });
/** The view and selection the user is looking at. A filter that is not valid DSL is rejected. */
const ChatContextBody = z.object({
  view: z
    .object({
      object: z.string().min(1),
      viewId: z.string().optional(),
      name: z.string().max(200).optional(),
      filter: FilterSchema.optional(),
      sort: z.unknown().optional(),
      search: z.string().max(200).optional(),
      count: z.number().int().min(0).optional(),
    })
    .optional(),
  selection: z.object({ object: z.string().min(1), ids: z.array(z.string().uuid()).max(500) }).optional(),
});
const Trigger = z.discriminatedUnion('type', [
  z.object({ type: z.literal('record_event'), event: z.string(), object: z.string().optional(), batchSeconds: z.number().int().min(1).max(3600).optional() }),
  z.object({ type: z.literal('cron'), cron: z.string().refine(isValidCron, 'Invalid cron expression') }),
]);
const AgentBody = z.object({
  name: z.string().min(1).max(80),
  prompt: z.string().default(''),
  modelTier: z.enum(['fast', 'smart']).default('smart'),
  model: z.string().nullable().default(null),
  tools: z.array(z.string()).default([]),
  responseSchema: z.record(z.string(), z.unknown()).nullable().default(null),
  roleId: z.string().uuid().nullable().default(null),
  triggers: z.array(Trigger).default([]),
  isActive: z.boolean().default(true),
});

@tenantRoute()
@Controller('ai')
export class AiController {
  constructor(
    private readonly gateway: AiGateway,
    private readonly chat: ChatService,
    private readonly skills: SkillService,
    private readonly agents: AgentService,
    private readonly assist: AiAssistService,
    private readonly admin: AiAdminService,
    private readonly usage: UsageService,
  ) {}

  // ---- settings and catalogue ----------------------------------------------------------------------------------

  /** Lets the web app explain why chat cannot answer: no provider, or credits used up. Any AI user may read it. */
  @Get('status')
  async status() {
    const ctx = ctxFor();
    const [settings, check, balance] = await Promise.all([
      this.gateway.getSettings(ctx.tenantId),
      this.usage.check({ tenantId: ctx.tenantId, metric: 'ai_tokens', quantity: 0, memberId: ctx.memberId }),
      this.usage.balance(ctx.tenantId).catch(() => null),
    ]);
    return {
      data: {
        configured: isAiConfigured(settings),
        isAdmin: ctx.permissionFlags.has(PermissionFlag.AI_SETTINGS),
        creditsExhausted: !check.allowed,
        credits: balance ? { balance: balance.balance, valueMinor: balance.valueMinor, currency: balance.currency } : null,
      },
    };
  }

  @Get('models')
  async models() {
    return { data: await this.gateway.listModels(ctxFor()) };
  }

  @Get('settings')
  async settings() {
    const ctx = ctxFor();
    return { data: await this.gateway.getSettings(ctx.tenantId) };
  }

  @Put('settings')
  async setSettings(@Body() body: unknown) {
    const ctx = ctxFor(PermissionFlag.AI_SETTINGS);
    const b = z
      .object({
        enabledModels: z.array(z.string()).nullable(),
        allowedProviders: z.array(z.string()).nullable(),
        allowedRegions: z.array(z.string()).nullable(),
        redactionEnabled: z.boolean(),
        sensitiveFields: z.array(z.string()),
        cacheEnabled: z.boolean(),
        auditRetentionDays: z.number().int().min(1).max(1095),
        mcpClientEnabled: z.boolean(),
        defaultSmartModel: z.string().nullable(),
        defaultFastModel: z.string().nullable(),
        monthlyCreditLimit: z.number().int().min(1).max(1_000_000_000).nullable(),
        fallbackEnabled: z.boolean(),
      })
      .partial()
      .parse(body);
    return { data: await this.gateway.setSettings(ctx, b) };
  }

  /** Workspace-owned provider keys. The key is write-only: it is encrypted on arrival and only its last four characters are ever shown again. */
  @Put('provider-keys/:provider')
  async setProviderKey(@Param('provider') provider: string, @Body() body: unknown) {
    const ctx = ctxFor(PermissionFlag.AI_SETTINGS);
    const b = z.object({ apiKey: z.string().trim().min(8).max(500), baseUrl: z.string().url().max(300).optional(), model: z.string().trim().max(100).optional() }).parse(body);
    if (provider === 'openai-compatible' && !b.baseUrl) throw new BadRequestException('An OpenAI-compatible endpoint needs its base URL');
    return { data: await this.gateway.setProviderKey(ctx, provider, b) };
  }

  @Delete('provider-keys/:provider')
  async removeProviderKey(@Param('provider') provider: string) {
    await this.gateway.removeProviderKey(ctxFor(PermissionFlag.AI_SETTINGS), provider);
    return { data: { ok: true } };
  }

  @Get('usage')
  async usageSummary() {
    return { data: await this.admin.usageSummary(ctxFor(PermissionFlag.AI_SETTINGS)) };
  }

  @Get('call-logs')
  async callLogs(@Query('limit') limit?: string) {
    return { data: await this.gateway.listCallLogs(ctxFor(PermissionFlag.AI_SETTINGS), Math.min(Number(limit) || 50, 200)) };
  }

  @Put('templates/:name')
  async publishTemplate(@Param('name') name: string, @Body() body: unknown) {
    const ctx = ctxFor(PermissionFlag.AI_SETTINGS);
    const b = z.object({ locale: z.string().default('en'), body: z.string().min(1) }).parse(body);
    return { data: await this.gateway.publishTemplate(ctx, name, b.locale, b.body) };
  }

  // ---- prompts and tools (settings) ---------------------------------------------------------------------------

  @Get('prompts')
  async prompts() {
    return { data: await this.admin.listPrompts(ctxFor(PermissionFlag.AI_SETTINGS)) };
  }

  @Get('prompts/:name/versions')
  async promptVersions(@Param('name') name: string, @Query('locale') locale = 'en') {
    return { data: await this.admin.versions(ctxFor(PermissionFlag.AI_SETTINGS), name, z.enum(PROMPT_LOCALES).parse(locale)) };
  }

  @Put('prompts/:name')
  async putPrompt(@Param('name') name: string, @Body() body: unknown) {
    const b = z.object({ locale: z.enum(PROMPT_LOCALES).default('en'), body: z.string() }).parse(body);
    return { data: await this.admin.publish(ctxFor(PermissionFlag.AI_SETTINGS), name, b.locale, b.body) };
  }

  @Post('prompts/:name/restore')
  async restorePrompt(@Param('name') name: string, @Body() body: unknown) {
    const b = z.object({ locale: z.enum(PROMPT_LOCALES).default('en'), version: z.number().int().min(1) }).parse(body);
    return { data: await this.admin.restore(ctxFor(PermissionFlag.AI_SETTINGS), name, b.locale, b.version) };
  }

  @Get('tools')
  async tools() {
    return { data: await this.admin.listTools(ctxFor(PermissionFlag.AI_SETTINGS)) };
  }

  @Put('tools/:name')
  async setTool(@Param('name') name: string, @Body() body: unknown) {
    const b = z.object({ enabled: z.boolean().optional(), approval: z.enum(['default', 'always', 'never']).optional() }).refine((v) => v.enabled !== undefined || v.approval !== undefined, 'Nothing to change').parse(body);
    return { data: await this.admin.setTool(ctxFor(PermissionFlag.AI_SETTINGS), name, b) };
  }

  // ---- threads and chat ----------------------------------------------------------------------------------------

  @Get('threads')
  async threads() {
    return { data: await this.chat.listThreads(ctxFor()) };
  }

  @Post('threads')
  async createThread(@Body() body: unknown) {
    const b = z.object({ title: z.string().optional(), recordRef: Mention.optional() }).parse(body ?? {});
    return { data: await this.chat.createThread(ctxFor(), b) };
  }

  @Get('threads/:id/messages')
  async messages(@Param('id') id: string) {
    const ctx = ctxFor();
    return { data: await this.chat.messages(ctx, id), pendingApprovals: await this.chat.pendingApprovals(ctx, id) };
  }

  @Patch('threads/:id')
  async rename(@Param('id') id: string, @Body() body: unknown) {
    await this.chat.rename(ctxFor(), id, z.object({ title: z.string().min(1).max(120) }).parse(body).title);
    return { data: { ok: true } };
  }

  @Delete('threads/:id')
  async deleteThread(@Param('id') id: string) {
    await this.chat.deleteThread(ctxFor(), id);
    return { data: { ok: true } };
  }

  @Post('threads/:id/share')
  async share(@Param('id') id: string, @Body() body: unknown) {
    await this.chat.share(ctxFor(), id, z.object({ memberIds: z.array(z.string().uuid()) }).parse(body).memberIds);
    return { data: { ok: true } };
  }

  /** Streams the assistant turn as SSE: text, tool_call, tool_result, approval_required, done, error. */
  @Post('threads/:id/messages')
  async send(@Param('id') id: string, @Body() body: unknown, @Res() res: Response) {
    const ctx = ctxFor();
    const b = z.object({ text: z.string().min(1).max(20000), mentions: z.array(Mention).optional(), skills: z.array(z.string()).optional(), context: ChatContextBody.optional() }).parse(body);
    await sse(res, this.chat.send(ctx, id, b));
  }

  @Post('approvals/:id/decision')
  async decide(@Param('id') id: string, @Body() body: unknown, @Res() res: Response) {
    const ctx = ctxFor();
    const b = z.object({ decision: z.enum(['approve', 'reject']), editedArgs: z.record(z.string(), z.unknown()).optional(), answer: z.unknown().optional() }).parse(body);
    await sse(res, this.chat.decide(ctx, id, b));
  }

  // ---- one-shot helpers ----------------------------------------------------------------------------------------

  @Post('summarise')
  async summarise(@Body() body: unknown) {
    const b = z.object({ object: z.string(), id: z.string().uuid() }).parse(body);
    return { data: await this.assist.summariseRecord(ctxFor(), b.object, b.id) };
  }

  @Post('sentiment')
  async sentiment(@Body() body: unknown) {
    const b = z.object({ object: z.string(), id: z.string().uuid() }).parse(body);
    return { data: await this.assist.sentimentForRecord(ctxFor(), b.object, b.id) };
  }

  @Post('draft-reply')
  async draft(@Body() body: unknown) {
    const b = z.object({ message: z.string().default(''), tone: z.enum(['friendly', 'formal', 'concise']).optional(), target: Mention.optional() }).parse(body);
    return { data: await this.assist.draftReply(ctxFor(), b) };
  }

  // ---- skills --------------------------------------------------------------------------------------------------

  @Get('skills')
  async listSkills() {
    const ctx = ctxFor();
    // Admins see (and edit) every skill; everyone else only the ones their roles and teams allow.
    return { data: await this.skills.list(ctx, { usableOnly: !ctx.permissionFlags.has(PermissionFlag.AI_SETTINGS) }) };
  }

  @Put('skills/:name')
  async putSkill(@Param('name') name: string, @Body() body: unknown) {
    const ctx = ctxFor(PermissionFlag.AI_SETTINGS);
    const b = z.object({ label: z.string().min(1), description: z.string().default(''), body: z.string().min(1), isActive: z.boolean().default(true), allowedRoleIds: z.array(z.string().uuid()).max(50).default([]), allowedTeamIds: z.array(z.string().uuid()).max(50).default([]) }).parse(body);
    return { data: await this.skills.upsert(ctx, { name, ...b }) };
  }

  @Delete('skills/:name')
  async deleteSkill(@Param('name') name: string) {
    await this.skills.remove(ctxFor(PermissionFlag.AI_SETTINGS), name);
    return { data: { ok: true } };
  }

  // ---- agents --------------------------------------------------------------------------------------------------

  @Get('agents')
  async listAgents() {
    return { data: await this.agents.list(ctxFor(PermissionFlag.AI_SETTINGS)) };
  }

  @Post('agents')
  async createAgent(@Body() body: unknown) {
    return { data: await this.agents.create(ctxFor(PermissionFlag.AI_SETTINGS), AgentBody.parse(body)) };
  }

  @Patch('agents/:id')
  async updateAgent(@Param('id') id: string, @Body() body: unknown) {
    return { data: await this.agents.update(ctxFor(PermissionFlag.AI_SETTINGS), id, AgentBody.partial().parse(body)) };
  }

  @Delete('agents/:id')
  async deleteAgent(@Param('id') id: string) {
    await this.agents.remove(ctxFor(PermissionFlag.AI_SETTINGS), id);
    return { data: { ok: true } };
  }

  @Get('agents/:id/runs')
  async runs(@Param('id') id: string) {
    return { data: await this.agents.runs(ctxFor(PermissionFlag.AI_SETTINGS), id) };
  }

  @Post('agents/:id/run')
  async runAgent(@Param('id') id: string, @Body() body: unknown) {
    const ctx = ctxFor(PermissionFlag.AI_SETTINGS);
    await this.agents.get(ctx, id);
    return { data: await this.agents.run(ctx.tenantId, id, (body as { input?: unknown } | undefined)?.input ?? null) };
  }

  @Post('agents/runs/:runId/resume')
  async resume(@Param('runId') runId: string, @Body() body: unknown) {
    const ctx = ctxFor(PermissionFlag.AI_SETTINGS);
    const b = z.object({ approvalId: z.string().uuid(), decision: z.enum(['approve', 'reject']), editedArgs: z.record(z.string(), z.unknown()).optional(), answer: z.unknown().optional() }).parse(body);
    return { data: await this.agents.resume(ctx, runId, b.approvalId, b) };
  }
}
