import { Global, Inject, Injectable, Module, OnModuleInit, Optional } from '@nestjs/common';
import { FoundationPermissionPort, FoundationRecordGateway } from './adapters/foundation';
import { AgentService } from './agents/agent.service';
import { AiAdminService } from './admin.service';
import { AiController } from './ai.controller';
import { AiAssistService } from './assist.service';
import { ChatService } from './chat/chat.service';
import { AiGateway } from './gateway/gateway.service';
import { PERMISSION_PORT, RECORD_GATEWAY, RecordGateway, VIEWS_PORT, ViewsPort, WEB_SEARCH_PORT, WebSearchPort, WORKFLOW_PORT, WorkflowPort } from './ports';
import Anthropic from '@anthropic-ai/sdk';
import { UsageService } from '../usage/usage.service';
import { AnthropicWebSearch, DEFAULT_WEB_SEARCH_MODEL } from './adapters/anthropic-web-search';
import { SkillService } from './skills/skill.service';
import { registerBuiltinTools } from './tools/builtin';
import { ToolRegistry } from './tools/registry';

/** Registers the built-in tools once the container is ready. Other streams may bind VIEWS_PORT, WORKFLOW_PORT, WEB_SEARCH_PORT. */
@Injectable()
class AiToolBootstrap implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly gateway: AiGateway,
    private readonly skills: SkillService,
    private readonly admin: AiAdminService,
    @Inject(RECORD_GATEWAY) private readonly records: RecordGateway,
    @Inject(PERMISSION_PORT) private readonly permissions: FoundationPermissionPort,
    @Optional() @Inject(VIEWS_PORT) private readonly views?: ViewsPort,
    @Optional() @Inject(WORKFLOW_PORT) private readonly workflows?: WorkflowPort,
    @Optional() @Inject(WEB_SEARCH_PORT) private readonly webSearch?: WebSearchPort,
  ) {}

  onModuleInit(): void {
    this.admin.attach();
    this.skills.registerTools(this.registry);
    registerBuiltinTools(this.registry, { records: this.records, permissions: this.permissions, views: this.views, workflows: this.workflows, webSearch: this.webSearch, gateway: this.gateway });
  }
}

/** Web search runs on the platform Anthropic key (the same one chat uses), so it is bound only when that key exists. */
export function webSearchFromEnv(usage: Pick<UsageService, 'record'> | undefined, env: NodeJS.ProcessEnv = process.env): AnthropicWebSearch | undefined {
  if (!env.ANTHROPIC_API_KEY) return undefined;
  const credits = Number(env.AI_WEB_SEARCH_CREDITS ?? 2);
  const split = (v?: string) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
  return new AnthropicWebSearch({
    client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
    model: env.AI_WEB_SEARCH_MODEL ?? DEFAULT_WEB_SEARCH_MODEL,
    allowedDomains: split(env.AI_WEB_SEARCH_ALLOWED_DOMAINS),
    blockedDomains: split(env.AI_WEB_SEARCH_BLOCKED_DOMAINS),
    onUsage: async (ctx, e) => {
      if (!ctx || !usage) return;
      await usage.record({ tenantId: ctx.tenantId, kind: 'ai_web_search', quantity: Math.max(1, e.searches), memberId: ctx.memberId, credits, meta: { model: e.model, input: e.inputTokens, output: e.outputTokens } });
    },
  });
}

@Global()
@Module({
  controllers: [AiController],
  providers: [
    AiAdminService, AiGateway, ToolRegistry, SkillService, ChatService, AgentService, AiAssistService, AiToolBootstrap,
    FoundationRecordGateway, FoundationPermissionPort,
    { provide: RECORD_GATEWAY, useExisting: FoundationRecordGateway },
    { provide: PERMISSION_PORT, useExisting: FoundationPermissionPort },
    { provide: WEB_SEARCH_PORT, inject: [{ token: UsageService, optional: true }], useFactory: (u?: UsageService) => webSearchFromEnv(u) },
  ],
  exports: [AiGateway, ToolRegistry, SkillService, ChatService, AgentService, AiAssistService, RECORD_GATEWAY, PERMISSION_PORT],
})
export class AiModule {}
