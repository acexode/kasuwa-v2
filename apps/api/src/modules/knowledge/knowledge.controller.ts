import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AnswerBotService } from './answer-bot.service';
import { ASSIST_MODES, KnowledgeAuthoringService } from './knowledge-authoring.service';
import { KnowledgeInsightsService } from './knowledge-insights.service';
import { KnowledgeService } from './knowledge.service';

const uuid = z.string().uuid();
// Two or three letters, so Nigerian Pidgin (pcm), Yoruba (yo) and Hausa (ha) all fit.
const locale = z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/);
const article = z.object({
  title: z.string().min(1).max(300), body: z.string().max(200_000), summary: z.string().max(1000).nullable().optional(), categoryId: uuid.nullable().optional(),
  visibility: z.enum(['internal', 'public']).optional(), slug: z.string().min(1).max(80).optional(),
});

@ApiTags('knowledge')
@Controller('knowledge')
export class KnowledgeController {
  constructor(private readonly kb: KnowledgeService, private readonly bot: AnswerBotService, private readonly perms: PermissionService, private readonly insights: KnowledgeInsightsService, private readonly authoring: KnowledgeAuthoringService) {}

  /** Everything the knowledge base page shows in one read: counts, articles with usage figures, gaps and reused replies. */
  @Get('overview')
  @TenantRoute()
  async overview(@Ctx() ctx: RequestContext) { return { data: await this.insights.overview(ctx) }; }

  /** Drafts an article from a reply agents keep reusing (AI rewrite when a provider is configured, the reply text otherwise). */
  @Post('drafts/from-reply')
  @TenantRoute()
  @HttpCode(200)
  async draftFromReply(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.insights.draftFromReply(ctx, parse(z.object({ key: z.string().regex(/^[0-9a-f]{32}$/) }), body).key) };
  }

  /** Draft for a search nobody answered: matching solved tickets become the sources. */
  @Post('drafts/from-search')
  @TenantRoute()
  @HttpCode(200)
  async draftFromSearch(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.authoring.draftFromSearch(ctx, parse(z.object({ query: z.string().trim().min(2).max(200) }), body).query) };
  }

  /** Rewrite, extend, shorten or simplify a passage through the AI gateway. */
  @Post('assist')
  @TenantRoute()
  @HttpCode(200)
  async assist(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ mode: z.enum(ASSIST_MODES), text: z.string().min(1).max(6000) }), body);
    return { data: await this.authoring.assist(ctx, b.mode, b.text) };
  }

  @Get('languages')
  @TenantRoute()
  async languages(@Ctx() ctx: RequestContext) { return { data: await this.authoring.languages(ctx) }; }

  @Get('categories')
  @TenantRoute()
  async categories(@Ctx() ctx: RequestContext) { return { data: await this.kb.listCategories(ctx) }; }

  @Post('categories')
  @TenantRoute()
  async createCategory(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN);
    return { data: await this.kb.createCategory(ctx, parse(z.object({ name: z.string().min(1).max(120), parentId: uuid.nullable().optional(), position: z.number().int().optional() }), body)) };
  }

  @Patch('categories/:id')
  @TenantRoute()
  async updateCategory(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN);
    return { data: await this.kb.updateCategory(ctx, id, parse(z.object({ name: z.string().min(1).max(120), parentId: uuid.nullable(), position: z.number().int() }).partial(), body)) };
  }

  @Delete('categories/:id')
  @TenantRoute()
  async deleteCategory(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN);
    await this.kb.deleteCategory(ctx, id);
    return { data: { id } };
  }

  @Post('articles')
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(article.extend({ locale: locale.optional(), programmeId: uuid.nullable().optional() }), body);
    return { data: await this.kb.createArticle(ctx, b) };
  }

  @Patch('articles/:id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.kb.updateArticle(ctx, id, parse(article.partial().extend({ note: z.string().max(500).optional() }), body)) };
  }

  @Post('articles/:id/submit')
  @TenantRoute()
  @HttpCode(200)
  async submit(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.kb.transition(ctx, id, 'submit', parse(z.object({ reviewerId: uuid.nullable().optional() }), body ?? {})) };
  }

  @Post('articles/:id/approve')
  @TenantRoute()
  @HttpCode(200)
  async approve(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.kb.transition(ctx, id, 'approve', parse(z.object({ note: z.string().max(500).optional() }), body ?? {})) };
  }

  @Post('articles/:id/reject')
  @TenantRoute()
  @HttpCode(200)
  async reject(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.kb.transition(ctx, id, 'reject', parse(z.object({ note: z.string().min(1).max(500) }), body ?? {})) };
  }

  @Post('articles/:id/archive')
  @TenantRoute()
  @HttpCode(200)
  async archive(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.kb.transition(ctx, id, 'archive') }; }

  @Post('articles/:id/restore')
  @TenantRoute()
  @HttpCode(200)
  async restore(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.kb.transition(ctx, id, 'restore') }; }

  @Get('articles/:id/versions')
  @TenantRoute()
  async versions(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.kb.versions(ctx, id) }; }

  @Post('articles/:id/versions/:version/restore')
  @TenantRoute()
  @HttpCode(200)
  async restoreVersion(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('version') version: string) {
    return { data: await this.kb.restoreVersion(ctx, id, parse(z.coerce.number().int().min(1), version)) };
  }

  @Get('articles/:id/tickets')
  @TenantRoute()
  async linkedTickets(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.kb.linkedTickets(ctx, id) }; }

  @Get('articles/:id/translations')
  @TenantRoute()
  async translations(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.kb.translations(ctx, id) }; }

  /** Authoring extras: search terms, the facts-checked tick, the chosen reviewer and the sources of an AI draft. */
  @Get('articles/:id/meta')
  @TenantRoute()
  async meta(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.authoring.getMeta(ctx, id) }; }

  @Patch('articles/:id/meta')
  @TenantRoute()
  async saveMeta(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ searchTerms: z.array(z.string().max(60)).max(40), factsChecked: z.boolean(), reviewerId: uuid.nullable() }).partial(), body);
    return { data: await this.authoring.saveMeta(ctx, id, b) };
  }

  @Get('articles/:id/term-stats')
  @TenantRoute()
  async termStats(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.authoring.termStats(ctx, id) }; }

  @Post('articles/:id/translations/ai')
  @TenantRoute()
  @HttpCode(200)
  async translateWithAi(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.authoring.translateWithAi(ctx, id, parse(z.object({ locale }), body).locale) };
  }

  @Post('articles/:id/translations')
  @TenantRoute()
  async addTranslation(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ locale, title: z.string().min(1).max(300).optional(), body: z.string().max(200_000).optional(), summary: z.string().max(1000).nullable().optional() }), body);
    return { data: await this.kb.addTranslation(ctx, id, b.locale, b) };
  }

  /** Agent-side search: every published article, internal ones included. `scope=public` previews what the portal sees. */
  @Get('search')
  @TenantRoute()
  async search(@Ctx() ctx: RequestContext, @Query('q') q?: string, @Query('scope') scope?: string, @Query('locale') loc?: string, @Query('limit') limit?: string) {
    const b = parse(z.object({ q: z.string().min(1).max(500), scope: z.enum(['internal', 'public']).default('internal'), locale: locale.optional(), limit: z.coerce.number().int().min(1).max(25).default(8) }), { q, scope, locale: loc, limit });
    return { data: await this.kb.searchFor(ctx, b.q, { scope: b.scope, locale: b.locale, limit: b.limit, log: 'agent' }) };
  }

  /** RAG answer with citations. Agents get internal articles too (`includeInternal`). */
  @Post('answer')
  @TenantRoute()
  @HttpCode(200)
  async answer(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ question: z.string().min(1).max(1000), locale: locale.optional(), includeInternal: z.boolean().optional() }), body);
    return { data: await this.bot.answerFor(ctx, b.question, b) };
  }
}
