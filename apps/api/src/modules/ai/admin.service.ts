import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { notFound, unprocessable } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AiGateway } from './gateway/gateway.service';
import { BUILTIN_TEMPLATES, pickTemplate } from './gateway/prompts';
import { UsageService } from '../usage/usage.service';
import { limitStatus } from './gateway/monthly-limit';
import { LOCKED_TOOLS, ToolRegistry, type ApprovalMode } from './tools/registry';

/** Prompts a workspace admin may rewrite, with the variables each one receives. */
export const EDITABLE_PROMPTS: Record<string, string[]> = {
  'chat.system': ['userName', 'language'],
  'agent.system': ['agentName', 'language'],
  'reply.draft': ['tone', 'userName', 'message', 'context'],
  'call.summary': ['transcript'],
  'record.summary': ['object', 'context'],
};
export const PROMPT_LOCALES = ['en', 'fr', 'pcm'] as const;
const MAX_PROMPT_CHARS = 8000;

export type PromptVersion = { name: string; locale: string; version: number; body: string; builtin: boolean; createdAt: string | null };

@Injectable()
export class AiAdminService {
  constructor(private readonly dbs: DbService, private readonly gateway: AiGateway, private readonly registry: ToolRegistry, private readonly usage: UsageService) {}

  /** Loads the per-tenant switches into the registry cache. Called once at boot. */
  attach(): void {
    this.registry.setDisabledLoader((tenantId) =>
      this.dbs.withTenantTx(systemContext(tenantId), async (tx) => (await rows<{ tool_name: string }>(tx, sql`select tool_name from ai_tool_setting where not enabled`)).map((r) => r.tool_name)),
    );
    this.registry.setApprovalLoader((tenantId) =>
      this.dbs.withTenantTx(systemContext(tenantId), async (tx) => {
        const r = await rows<{ tool_name: string; approval: ApprovalMode }>(tx, sql`select tool_name, approval from ai_tool_setting where approval <> 'default'`);
        return Object.fromEntries(r.map((x) => [x.tool_name, x.approval]));
      }),
    );
  }

  // ---- prompts -------------------------------------------------------------------------------------------------

  private assertEditable(name: string): void {
    if (!EDITABLE_PROMPTS[name]) throw notFound(`Prompt ${name} is not editable`);
  }

  /** The prompt each editable name resolves to for every supported locale. */
  async listPrompts(ctx: RequestContext) {
    const out = [];
    for (const name of Object.keys(EDITABLE_PROMPTS)) {
      const tenant = await this.tenantVersions(ctx, name);
      for (const locale of PROMPT_LOCALES) {
        const cur = pickTemplate(name, locale, tenant.map((t) => ({ name, locale: t.locale, version: t.version, body: t.body })));
        if (!cur) continue;
        out.push({ name, locale, resolvedLocale: cur.locale, version: cur.version, body: cur.body, isDefault: !tenant.some((t) => t.locale === cur.locale && t.version === cur.version), variables: EDITABLE_PROMPTS[name] });
      }
    }
    return out;
  }

  private async tenantVersions(ctx: RequestContext, name: string): Promise<PromptVersion[]> {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<{ locale: string; version: number; body: string; created_at: string }>(tx, sql`select locale, version, body, created_at from ai_prompt_template where name = ${name} order by version desc`),
    );
    return r.map((x) => ({ name, locale: x.locale, version: x.version, body: x.body, builtin: false, createdAt: x.created_at }));
  }

  async versions(ctx: RequestContext, name: string, locale: string): Promise<PromptVersion[]> {
    this.assertEditable(name);
    const builtin = BUILTIN_TEMPLATES.filter((t) => t.name === name && t.locale === locale).map<PromptVersion>((t) => ({ name, locale, version: t.version, body: t.body, builtin: true, createdAt: null }));
    const mine = (await this.tenantVersions(ctx, name)).filter((v) => v.locale === locale);
    return [...mine, ...builtin].sort((a, b) => b.version - a.version);
  }

  async publish(ctx: RequestContext, name: string, locale: string, body: string) {
    this.assertEditable(name);
    const text = body.trim();
    if (!text) throw unprocessable('A prompt cannot be empty');
    if (text.length > MAX_PROMPT_CHARS) throw unprocessable(`A prompt can be at most ${MAX_PROMPT_CHARS} characters`);
    const allowed = new Set(EDITABLE_PROMPTS[name]);
    const unknown = [...text.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)].map((m) => m[1]!).filter((v) => !allowed.has(v));
    if (unknown.length) throw unprocessable(`Unknown variable ${[...new Set(unknown)].map((v) => `{{${v}}}`).join(', ')}. Available: ${[...allowed].map((v) => `{{${v}}}`).join(', ')}`);
    return this.gateway.publishTemplate(ctx, name, locale, text);
  }

  /** Publishes an older (or built-in) version's body as a new version, so history stays append-only. */
  async restore(ctx: RequestContext, name: string, locale: string, version: number) {
    const hit = (await this.versions(ctx, name, locale)).find((v) => v.version === version);
    if (!hit) throw notFound('Version not found');
    return this.publish(ctx, name, locale, hit.body);
  }

  // ---- tools ---------------------------------------------------------------------------------------------------

  async listTools(ctx: RequestContext) {
    await this.registry.refreshDisabled(ctx.tenantId, true);
    return this.registry
      .all()
      .filter((t) => !t.tenantId || t.tenantId === ctx.tenantId)
      .map((t) => ({
        name: t.name,
        description: t.description,
        kind: t.kind,
        flag: t.flag ?? null,
        source: t.tenantId ? 'mcp' : 'builtin',
        /** What the tool does on its own; `approval` is the workspace override and `needsApproval` the effective answer. */
        defaultNeedsApproval: t.kind === 'pause' || typeof t.needsApproval === 'function' || t.needsApproval === true,
        approval: this.registry.approvalMode(ctx.tenantId, t.name),
        needsApproval: t.kind === 'pause' || this.registry.approvalMode(ctx.tenantId, t.name) === 'always' || (this.registry.approvalMode(ctx.tenantId, t.name) !== 'never' && (typeof t.needsApproval === 'function' || t.needsApproval === true)),
        locked: LOCKED_TOOLS.has(t.name),
        enabled: !this.registry.isDisabled(ctx.tenantId, t.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async setTool(ctx: RequestContext, name: string, patch: { enabled?: boolean; approval?: ApprovalMode }) {
    const t = this.registry.get(name);
    if (!t || (t.tenantId && t.tenantId !== ctx.tenantId)) throw notFound(`Unknown tool ${name}`);
    if (LOCKED_TOOLS.has(name)) throw unprocessable(`${name} is required by every agent and cannot be changed`);
    if (patch.approval && t.kind === 'pause') throw unprocessable(`${name} always waits for a person`);
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(sql`insert into ai_tool_setting (tenant_id, tool_name, enabled, approval, updated_by) values (${ctx.tenantId}, ${name}, ${patch.enabled ?? true}, ${patch.approval ?? 'default'}, ${ctx.userId})
        on conflict (tenant_id, tool_name) do update set enabled = coalesce(${patch.enabled ?? null}, ai_tool_setting.enabled), approval = coalesce(${patch.approval ?? null}, ai_tool_setting.approval), updated_by = excluded.updated_by, updated_at = now()`),
    );
    await this.registry.refreshDisabled(ctx.tenantId, true);
    return { name, enabled: !this.registry.isDisabled(ctx.tenantId, name), approval: this.registry.approvalMode(ctx.tenantId, name) };
  }

  // ---- usage ---------------------------------------------------------------------------------------------------

  /** What the AI settings pages show beside the controls: this month's use, spend by model, and tool calls over 30 days. */
  async usageSummary(ctx: RequestContext) {
    const balance = await this.usage.balance(ctx.tenantId).catch(() => null);
    const d = await this.dbs.withTenantTx(ctx, async (tx) => {
      const month = sql`date_trunc('month', now())`;
      const totals = await row<{ credits: string; summaries: string }>(tx, sql`select coalesce(sum(credits), 0) credits, count(*) filter (where template in ('record.summary', 'call.summary')) summaries from ai_call_log where created_at >= ${month}`);
      const chats = await row<{ n: string }>(tx, sql`select count(*) n from ai_thread where created_at >= ${month}`);
      const runs = await row<{ n: string }>(tx, sql`select count(*) n from ai_agent_run where created_at >= ${month}`);
      const models = await rows<{ model: string; credits: string; calls: string }>(tx, sql`select model, coalesce(sum(credits), 0) credits, count(*) calls from ai_call_log where created_at >= ${month} group by model order by sum(credits) desc`);
      const tools = await rows<{ name: string; uses: string }>(
        tx,
        sql`select name, sum(n) uses from (
              select p->>'name' name, count(*) n from ai_message m, jsonb_array_elements(case when jsonb_typeof(m.parts) = 'array' then m.parts else '[]'::jsonb end) p
                where m.created_at > now() - interval '30 days' and p->>'type' = 'tool-call' group by 1
              union all
              select s->>'name', count(*) from ai_agent_run r, jsonb_array_elements(case when jsonb_typeof(r.steps) = 'array' then r.steps else '[]'::jsonb end) s
                where r.created_at > now() - interval '30 days' and s->>'type' = 'tool_call' group by 1
            ) t where name is not null group by name`,
      );
      return { totals, chats, runs, models, tools };
    });
    const credits = Number(d.totals?.credits ?? 0);
    const price = balance?.creditPriceMinor ?? 100;
    const limit = limitStatus(credits, (await this.gateway.getSettings(ctx.tenantId)).monthlyCreditLimit);
    return {
      month: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(),
      credits: { used: credits, balance: balance?.balance ?? null, currency: balance?.currency ?? 'NGN', costMinor: Math.round(credits * price), limit: limit.limit, percentUsed: limit.percentUsed, limitState: limit.state },
      counts: { chats: Number(d.chats?.n ?? 0), summaries: Number(d.totals?.summaries ?? 0), agentRuns: Number(d.runs?.n ?? 0) },
      models: d.models.map((m) => ({ model: m.model, credits: Number(m.credits), calls: Number(m.calls), costMinor: Math.round(Number(m.credits) * price) })),
      tools: Object.fromEntries(d.tools.map((t) => [t.name, Number(t.uses)])),
    };
  }
}
