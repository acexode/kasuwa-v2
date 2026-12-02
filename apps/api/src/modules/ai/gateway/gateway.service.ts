import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { EncryptionService } from '../../../core/crypto/encryption.service';
import { DbService, row, rows } from '../../../core/db/db.service';
import { type RequestContext, systemContext } from '../../../core/request-context/request-context';
import { UsageService } from '../../usage/usage.service';
import type { CheckResult, UsageSubject } from '../../usage/usage.types';
import { AiSdkProvider } from '../llm/aisdk.provider';
import { defaultModel, MODEL_CATALOGUE, providerAvailability } from '../llm/catalogue';
import { MockProvider } from '../llm/mock.provider';
import type { CatalogueModel, LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStreamEvent, LlmToolSpec, ModelTier } from '../llm/types';
import { BUILTIN_TEMPLATES, LANGUAGE_NAMES, PromptTemplate, pickTemplate, renderTemplate } from './prompts';
import type Redis from 'ioredis';
import { NotificationService } from '../../notifications/notifications.service';
import { S7_REDIS } from '../../usage/redis';
import { AiMonthlyLimitError, MonthlyUsageCache, limitStatus } from './monthly-limit';
import { MONTH_RESERVE, MonthlyMeter } from './monthly-meter';
import { createRedactor, Redactor } from './redact';

export type AiSettings = {
  enabledModels: string[] | null;
  allowedProviders: string[] | null;
  allowedRegions: string[] | null;
  redactionEnabled: boolean;
  sensitiveFields: string[];
  cacheEnabled: boolean;
  auditRetentionDays: number;
  mcpClientEnabled: boolean;
  /** Model that answers Smart / Fast work; null follows the built-in preference order. */
  defaultSmartModel: string | null;
  defaultFastModel: string | null;
  /** Credits the workspace may spend per calendar month; null means no limit. */
  monthlyCreditLimit: number | null;
  /** When a call fails, retry once on another allowed model (a different provider when there is one). */
  fallbackEnabled: boolean;
  /** Provider keys this workspace brought itself. Only a hint (last four characters) is ever shown; the key stays encrypted. */
  providerKeys: Record<string, ProviderKeyInfo>;
};

export type ProviderKeyInfo = { last4: string; baseUrl?: string; model?: string };
type KeyBlob = Record<string, ProviderKeyInfo & { enc: string }>;

const KEY_ENV: Record<string, string> = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', google: 'GOOGLE_GENERATIVE_AI_API_KEY', 'openai-compatible': 'OPENAI_COMPATIBLE_API_KEY' };
export const KEYED_PROVIDERS = Object.keys(KEY_ENV);

/**
 * The environment the model call sees: platform keys, overlaid by the workspace's own. Without `decrypt` the overlaid values are
 * placeholders, which is enough to answer "is this provider available?".
 */
export function effectiveEnv(settings: Pick<AiSettings, 'providerKeys'>, env: NodeJS.ProcessEnv = process.env, keys?: KeyBlob, decrypt?: (enc: string) => string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const [provider, info] of Object.entries(settings.providerKeys)) {
    const name = KEY_ENV[provider];
    if (!name) continue;
    const enc = keys?.[provider]?.enc;
    out[name] = decrypt && enc ? decrypt(enc) : 'workspace-key';
    if (provider === 'openai-compatible') {
      if (info.baseUrl) out.OPENAI_COMPATIBLE_BASE_URL = info.baseUrl;
      if (info.model) out.OPENAI_COMPATIBLE_MODEL = info.model;
    }
  }
  return out;
}

/** Pure: where to retry when `failed` errored. A different provider first (same tier, then any tier), then another model of the same provider. The offline mock is never a fallback. */
export function pickFallback(failed: CatalogueModel, candidates: CatalogueModel[]): CatalogueModel | undefined {
  const pool = candidates.filter((m) => m.id !== failed.id && m.provider !== 'mock');
  return pool.find((m) => m.provider !== failed.provider && m.tier === failed.tier) ?? pool.find((m) => m.provider !== failed.provider) ?? pool.find((m) => m.tier === failed.tier) ?? pool[0];
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabledModels: null,
  allowedProviders: null,
  allowedRegions: null,
  redactionEnabled: true,
  sensitiveFields: [],
  cacheEnabled: true,
  auditRetentionDays: 90,
  mcpClientEnabled: false,
  defaultSmartModel: null,
  defaultFastModel: null,
  monthlyCreditLimit: null,
  fallbackEnabled: false,
  providerKeys: {},
};

export class AiPolicyError extends Error {
  readonly code = 'ai_policy';
}
export class AiLimitError extends Error {
  readonly code = 'ai_limit';
  constructor(readonly result: CheckResult) {
    super(`AI call blocked: ${result.reason}`);
  }
}

export type GatewayRequest = {
  ctx: RequestContext;
  purpose: string;
  tier?: ModelTier;
  model?: string;
  system?: string;
  messages?: LlmMessage[];
  /** Renders a versioned template (locale from ctx) and appends it as the final user message. */
  prompt?: { template: string; vars?: Record<string, unknown> };
  tools?: LlmToolSpec[];
  responseSchema?: Record<string, unknown>;
  maxTokens?: number;
  /** Response cache; ignored when tools are offered. Default true when the tenant allows caching. */
  cache?: boolean;
  subjects?: UsageSubject[];
  signal?: AbortSignal;
};

export type GatewayResponse = LlmResponse & { model: string; provider: string; credits: number; cacheHit: boolean; redactions: number; callLogId?: string; fellBackFrom?: string };

type Prepared = {
  model: CatalogueModel;
  llmReq: LlmRequest;
  redactor: Redactor;
  settings: AiSettings;
  template?: PromptTemplate;
  cacheKey: string | null;
  useCache: boolean;
  /** Candidates the policy allows, and the environment (platform keys plus the workspace's own) providers run with. */
  candidates: CatalogueModel[];
  env: NodeJS.ProcessEnv;
  fellBackFrom?: string;
};

/** Pure policy filter: which catalogue models may this tenant use right now. */
export function eligibleModels(settings: AiSettings, catalogue: CatalogueModel[] = MODEL_CATALOGUE, env: NodeJS.ProcessEnv = effectiveEnv(settings)): CatalogueModel[] {
  const avail = providerAvailability(env);
  return catalogue.filter(
    (m) =>
      avail[m.provider] &&
      (!settings.enabledModels || settings.enabledModels.includes(m.id)) &&
      (!settings.allowedProviders || settings.allowedProviders.includes(m.provider)) &&
      (!settings.allowedRegions || settings.allowedRegions.includes(m.region)),
  );
}

/**
 * Every model call in Kasuwa goes through here: policy, redaction, limits, cache, provider, usage, audit.
 */
@Injectable()
export class AiGateway {
  private readonly providers = new Map<string, LlmProvider>();
  /** The workspace's limit setting, cached briefly; the credits spent live in the shared meter. */
  private readonly monthly = new MonthlyUsageCache();
  private readonly meter: MonthlyMeter;

  constructor(
    private readonly dbs: DbService,
    private readonly usage: UsageService,
    @Optional() @Inject('AI_PROVIDER_OVERRIDES') overrides?: LlmProvider[],
    @Optional() @Inject(S7_REDIS) redis?: Redis,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly crypto?: EncryptionService,
  ) {
    this.meter = new MonthlyMeter(redis);
    this.providers.set('mock', new MockProvider());
    for (const p of overrides ?? []) this.providers.set(p.id, p);
  }

  /** Registered providers (mock, tests) win; a workspace with its own key for the provider gets a client built with that key. */
  private provider(id: string, env?: NodeJS.ProcessEnv, own = false): LlmProvider {
    if (own && env && !this.providers.has(id)) return new AiSdkProvider(id as CatalogueModel['provider'], env);
    let p = this.providers.get(id);
    if (!p) {
      p = new AiSdkProvider(id as CatalogueModel['provider']);
      this.providers.set(id, p);
    }
    return p;
  }

  // ---- settings ------------------------------------------------------------------------------------------------

  async getSettings(tenantId: string): Promise<AiSettings> {
    return (await this.load(tenantId)).settings;
  }

  private async load(tenantId: string): Promise<{ settings: AiSettings; keys: KeyBlob }> {
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => row<Record<string, unknown>>(tx, sql`select * from ai_settings`)).catch(() => undefined);
    return r ? { settings: toSettings(r), keys: (r.provider_keys as KeyBlob | null) ?? {} } : { settings: DEFAULT_AI_SETTINGS, keys: {} };
  }

  /** Stores (or replaces) the workspace's own key for one provider, encrypted. */
  async setProviderKey(ctx: RequestContext, provider: string, input: { apiKey: string; baseUrl?: string; model?: string }): Promise<ProviderKeyInfo> {
    if (!KEY_ENV[provider]) throw new AiPolicyError(`${provider} does not take an API key`);
    if (!this.crypto) throw new AiPolicyError('The workspace encryption key is not configured');
    const info: ProviderKeyInfo = { last4: input.apiKey.slice(-4), ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}), ...(input.model ? { model: input.model } : {}) };
    const blob = JSON.stringify({ [provider]: { ...info, enc: this.crypto.encrypt(input.apiKey) } });
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`insert into ai_settings (tenant_id, provider_keys) values (${ctx.tenantId}, ${blob}::jsonb)
      on conflict (tenant_id) do update set provider_keys = ai_settings.provider_keys || excluded.provider_keys, updated_at = now()`));
    return info;
  }

  async removeProviderKey(ctx: RequestContext, provider: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update ai_settings set provider_keys = provider_keys - ${provider}, updated_at = now()`));
  }

  async setSettings(ctx: RequestContext, patch: Partial<AiSettings>): Promise<AiSettings> {
    const s = { ...(await this.getSettings(ctx.tenantId)), ...patch };
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(
        sql`insert into ai_settings (tenant_id, enabled_models, allowed_providers, allowed_regions, redaction_enabled, sensitive_fields, cache_enabled, audit_retention_days, mcp_client_enabled, fallback_enabled, default_smart_model, default_fast_model, monthly_credit_limit)
            values (${ctx.tenantId}, ${pgArr(s.enabledModels)}, ${pgArr(s.allowedProviders)}, ${pgArr(s.allowedRegions)}, ${s.redactionEnabled}, ${JSON.stringify(s.sensitiveFields)}::jsonb, ${s.cacheEnabled}, ${s.auditRetentionDays}, ${s.mcpClientEnabled}, ${s.fallbackEnabled}, ${s.defaultSmartModel}, ${s.defaultFastModel}, ${s.monthlyCreditLimit})
            on conflict (tenant_id) do update set enabled_models = excluded.enabled_models, allowed_providers = excluded.allowed_providers,
              allowed_regions = excluded.allowed_regions, redaction_enabled = excluded.redaction_enabled, sensitive_fields = excluded.sensitive_fields,
              cache_enabled = excluded.cache_enabled, audit_retention_days = excluded.audit_retention_days, mcp_client_enabled = excluded.mcp_client_enabled, fallback_enabled = excluded.fallback_enabled,
              default_smart_model = excluded.default_smart_model, default_fast_model = excluded.default_fast_model, monthly_credit_limit = excluded.monthly_credit_limit, updated_at = now()`,
      ),
    );
    this.monthly.clear(ctx.tenantId);
    // The limit may have moved either way: let the next call re-read the audit so the counter is exact.
    await this.meter.reset(ctx.tenantId);
    return s;
  }

  /** This month's credits spent, from the call audit (the same figure the usage panel shows). */
  async monthCredits(tenantId: string): Promise<number> {
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => row<{ c: string }>(tx, sql`select coalesce(sum(credits), 0) c from ai_call_log where created_at >= date_trunc('month', now())`));
    return Number(r?.c ?? 0);
  }

  /**
   * Refuses new calls once this month's credits reach the workspace limit, and holds a small reservation for the call that is about to run.
   * Check and hold are one atomic step on the shared meter, so parallel calls (even across API processes) cannot overshoot by a refresh window.
   * Returns the credits held, to be settled by `finish` or released if the call fails.
   */
  private async reserveMonthly(tenantId: string): Promise<{ limit: number | null; held: number }> {
    let e = this.monthly.get(tenantId);
    if (!e) {
      this.monthly.set(tenantId, (await this.getSettings(tenantId)).monthlyCreditLimit, 0);
      e = this.monthly.get(tenantId)!;
    }
    if (e.limit === null) return { limit: null, held: 0 };
    const r = await this.meter.reserve(tenantId, e.limit, MONTH_RESERVE, () => this.monthCredits(tenantId));
    if (!r.ok) {
      await this.tellAdmins(tenantId, e.limit, r.used);
      throw new AiMonthlyLimitError(r.used, e.limit);
    }
    return { limit: e.limit, held: MONTH_RESERVE };
  }

  /** Gives back a reservation when the call never produced a cost (provider error, cache hit, aborted stream). */
  private async release(tenantId: string, held: number): Promise<void> {
    if (held) await this.meter.settle(tenantId, -held);
  }

  /** In-app plus email notice to workspace admins, once per month at 80% and once at 100%. */
  private async tellAdmins(tenantId: string, limit: number, used: number): Promise<void> {
    if (!this.notifications) return;
    const state = limitStatus(used, limit).state;
    if (state !== 'warning' && state !== 'reached') return;
    if (!(await this.meter.firstTime(tenantId, state))) return;
    const admins = await this.dbs.withTenantTx(systemContext(tenantId), (tx) => rows<{ id: string }>(tx, sql`select distinct ra.target_id as id from role_assignment ra
      join role_permission_flag f on f.role_id = ra.role_id where ra.target_type = 'member' and f.flag in ('WORKSPACE', 'AI_SETTINGS')`)).catch(() => []);
    if (!admins.length) return;
    const pct = Math.round((used / limit) * 100);
    const reached = state === 'reached';
    await this.notifications.notify(tenantId, {
      memberIds: admins.map((a) => a.id),
      type: reached ? 'ai.limit_reached' : 'ai.limit_warning',
      title: reached ? 'Monthly AI limit reached' : `Monthly AI limit at ${pct}%`,
      body: reached
        ? `This workspace has used all ${limit.toLocaleString('en-US')} AI credits for the month. AI answers pause until next month, or until you raise the limit in Settings, AI, Models.`
        : `This workspace has used ${Math.round(used).toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} AI credits this month.`,
      link: '/settings/ai/models',
      data: { used: Math.round(used), limit, percent: pct },
    }).catch(() => undefined);
  }

  async listModels(ctx: RequestContext) {
    const settings = await this.getSettings(ctx.tenantId);
    const ok = new Set(eligibleModels(settings).map((m) => m.id));
    const env = effectiveEnv(settings);
    return MODEL_CATALOGUE.map((m) => ({ ...m, eligible: ok.has(m.id), available: providerAvailability(env)[m.provider], ownKey: !!settings.providerKeys[m.provider] }));
  }

  // ---- templates -----------------------------------------------------------------------------------------------

  async publishTemplate(ctx: RequestContext, name: string, locale: string, body: string): Promise<PromptTemplate> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const last = await row<{ v: number | null }>(tx, sql`select max(version) v from ai_prompt_template where name = ${name} and locale = ${locale}`);
      const builtin = BUILTIN_TEMPLATES.filter((t) => t.name === name && t.locale === locale).reduce((n, t) => Math.max(n, t.version), 0);
      const version = Math.max(last?.v ?? 0, builtin) + 1;
      await tx.execute(sql`insert into ai_prompt_template (tenant_id, name, version, locale, body) values (${ctx.tenantId}, ${name}, ${version}, ${locale}, ${body})`);
      return { name, version, locale, body };
    });
  }

  private async tenantTemplates(ctx: RequestContext, name: string): Promise<PromptTemplate[]> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<{ name: string; version: number; locale: string; body: string }>(tx, sql`select name, version, locale, body from ai_prompt_template where name = ${name}`));
    return r;
  }

  /** Renders a template for the caller's locale (used by chat for the system prompt). */
  async renderTemplate(ctx: RequestContext, name: string, vars: Record<string, unknown>): Promise<{ text: string; template: PromptTemplate }> {
    const t = pickTemplate(name, ctx.locale, await this.tenantTemplates(ctx, name));
    if (!t) throw new Error(`Unknown prompt template ${name}`);
    const language = LANGUAGE_NAMES[t.locale] ?? 'English';
    return { text: renderTemplate(t.body, { language, ...vars }), template: t };
  }

  // ---- calls ---------------------------------------------------------------------------------------------------

  private async prepare(req: GatewayRequest): Promise<Prepared> {
    const { settings, keys } = await this.load(req.ctx.tenantId);
    const decrypt = this.crypto ? (enc: string) => this.crypto!.decrypt(enc) : undefined;
    const env = effectiveEnv(settings, process.env, keys, decrypt);
    const candidates = eligibleModels(settings, MODEL_CATALOGUE, effectiveEnv(settings));
    if (!candidates.length) throw new AiPolicyError('No AI model is allowed by this workspace data policy');
    let model: CatalogueModel | undefined;
    if (req.model) {
      model = candidates.find((m) => m.id === req.model);
      if (!model) throw new AiPolicyError(`Model ${req.model} is not allowed by this workspace data policy`);
    } else {
      const tier = req.tier ?? 'smart';
      const chosen = tier === 'smart' ? settings.defaultSmartModel : settings.defaultFastModel;
      model = candidates.find((m) => m.id === chosen && m.tier === tier) ?? defaultModel(tier, candidates, effectiveEnv(settings)) ?? candidates.find((m) => m.tier === (req.tier ?? 'smart')) ?? candidates[0];
    }
    if (!model) throw new AiPolicyError('No matching model');

    const redactor = createRedactor({ enabled: settings.redactionEnabled });
    const messages: LlmMessage[] = [...(req.messages ?? [])];
    let template: PromptTemplate | undefined;
    if (req.prompt) {
      const { text, template: t } = await this.renderTemplate(req.ctx, req.prompt.template, req.prompt.vars ?? {});
      template = t;
      messages.push({ role: 'user', content: text });
    }
    const redactMsg = (m: LlmMessage): LlmMessage => {
      if (m.role === 'assistant') return { ...m, content: redactor.redact(m.content), toolCalls: m.toolCalls?.map((c) => ({ ...c, args: JSON.parse(redactor.redact(JSON.stringify(c.args))) as Record<string, unknown> })) };
      return { ...m, content: redactor.redact(m.content) } as LlmMessage;
    };
    const llmReq: LlmRequest = {
      model: model.id,
      system: req.system ? redactor.redact(req.system) : undefined,
      messages: messages.map(redactMsg),
      tools: req.tools,
      responseSchema: req.responseSchema,
      maxTokens: req.maxTokens,
      signal: req.signal,
    };
    const useCache = (req.cache ?? true) && settings.cacheEnabled && !req.tools?.length;
    const cacheKey = useCache ? createHash('sha256').update(JSON.stringify({ m: model.id, s: llmReq.system, ms: llmReq.messages, r: llmReq.responseSchema })).digest('hex') : null;
    return { model, llmReq, redactor, settings, template, cacheKey, useCache, candidates, env };
  }

  /** Runs every limit check; returns the monthly credits held for this call. */
  private async gate(req: GatewayRequest): Promise<number> {
    const { held } = await this.reserveMonthly(req.ctx.tenantId);
    try {
      const res = await this.usage.check({ tenantId: req.ctx.tenantId, metric: 'ai_tokens', quantity: 0, memberId: req.ctx.memberId, subjects: req.subjects });
      if (!res.allowed) throw new AiLimitError(res);
      // A per-call rate limit (metric `ai_call`) can be configured separately from the token quota.
      const rate = await this.usage.check({ tenantId: req.ctx.tenantId, metric: 'ai_call', quantity: 1, memberId: req.ctx.memberId, subjects: req.subjects });
      if (!rate.allowed) throw new AiLimitError(rate);
    } catch (e) {
      await this.release(req.ctx.tenantId, held);
      throw e;
    }
    return held;
  }

  async complete(req: GatewayRequest): Promise<GatewayResponse> {
    const held = await this.gate(req);
    try {
      const p = await this.prepare(req);
      if (p.cacheKey) {
        const hit = await this.dbs.withTenantTx(req.ctx, (tx) => row<{ response: string }>(tx, sql`select response from ai_cache where key = ${p.cacheKey} and created_at > now() - interval '24 hours'`));
        if (hit) {
          const out: LlmResponse = { text: hit.response, toolCalls: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, finish: 'stop' };
          const log = await this.finish(req, p, out, true, held);
          return { ...out, text: p.redactor.restore(out.text), ...log, cacheHit: true };
        }
      }
      let used = p;
      let raw: LlmResponse;
      try {
        raw = await this.run(used).generate(used.llmReq);
      } catch (e) {
        used = this.fallback(req, p, e);
        raw = await this.run(used).generate(used.llmReq);
      }
      return await this.afterCall(req, used, raw, held);
    } catch (e) {
      await this.release(req.ctx.tenantId, held);
      throw e;
    }
  }

  /** Streams text deltas (placeholders restored on the fly), then a final `done` with usage. */
  async *stream(req: GatewayRequest): AsyncGenerator<LlmStreamEvent | { type: 'meta'; response: GatewayResponse }> {
    const held = await this.gate(req);
    let settled = false;
    try {
    const p = await this.prepare({ ...req, cache: false });
    let pending = '';
    let final: LlmResponse | undefined;
    let started = false;
    let used = p;
    const events = async function* (self: AiGateway): AsyncGenerator<LlmStreamEvent> {
      try {
        for await (const ev of self.run(used).stream(used.llmReq)) {
          if (ev.type === 'text') started = true;
          yield ev;
        }
      } catch (e) {
        // Once text has reached the user the answer cannot be swapped for another model's.
        if (started) throw e;
        used = self.fallback(req, used, e);
        for await (const ev of self.run(used).stream(used.llmReq)) yield ev;
      }
    };
    for await (const ev of events(this)) {
      if (ev.type === 'done') {
        final = ev.response;
        continue;
      }
      pending += ev.delta;
      // Hold back a possibly unfinished placeholder, e.g. "[[EMA".
      const open = pending.lastIndexOf('[[');
      const safeEnd = open >= 0 && !pending.slice(open).includes(']]') ? open : pending.length;
      const out = pending.slice(0, safeEnd);
      pending = pending.slice(safeEnd);
      if (out) yield { type: 'text', delta: p.redactor.restore(out) };
    }
    if (pending) yield { type: 'text', delta: p.redactor.restore(pending) };
    if (!final) throw new Error('Provider stream ended without a result');
    settled = true;
    const response = await this.afterCall(req, used, final, held);
    yield { type: 'done', response };
    yield { type: 'meta', response };
    } finally {
      // An aborted or failed stream never reached `finish`, so its reservation goes back.
      if (!settled) await this.release(req.ctx.tenantId, held);
    }
  }

  private run(p: Prepared): LlmProvider {
    return this.provider(p.model.provider, p.env, true);
  }

  /** The prepared call retargeted at the fallback model, or the original error when fallback is off, not allowed or has nowhere to go. */
  private fallback(req: GatewayRequest, p: Prepared, error: unknown): Prepared {
    if (!p.settings.fallbackEnabled || req.signal?.aborted || (error as { name?: string } | undefined)?.name === 'AbortError' || p.fellBackFrom) throw error;
    const alt = pickFallback(p.model, p.candidates);
    if (!alt) throw error;
    return { ...p, model: alt, llmReq: { ...p.llmReq, model: alt.id }, fellBackFrom: p.model.id, cacheKey: null, useCache: false };
  }

  private async afterCall(req: GatewayRequest, p: Prepared, raw: LlmResponse, held: number): Promise<GatewayResponse> {
    const log = await this.finish(req, p, raw, false, held);
    if (p.cacheKey && raw.finish === 'stop' && raw.text) {
      await this.dbs.withTenantTx(req.ctx, (tx) =>
        tx.execute(sql`insert into ai_cache (tenant_id, key, response, model) values (${req.ctx.tenantId}, ${p.cacheKey}, ${raw.text}, ${p.model.id})
                       on conflict (tenant_id, key) do update set response = excluded.response, created_at = now()`),
      );
    }
    return {
      ...raw,
      text: p.redactor.restore(raw.text),
      toolCalls: raw.toolCalls.map((c) => ({ ...c, args: p.redactor.restoreDeep(c.args) })),
      ...log,
      cacheHit: false,
      ...(p.fellBackFrom ? { fellBackFrom: p.fellBackFrom } : {}),
    };
  }

  /** Records usage, credits and the redacted prompt/response audit row. */
  private async finish(req: GatewayRequest, p: Prepared, res: LlmResponse, cacheHit: boolean, held = 0) {
    const m = p.model;
    const credits = (res.usage.input / 1000) * m.creditsPer1kInput + (res.usage.output / 1000) * m.creditsPer1kOutput + ((res.usage.cacheRead + res.usage.cacheWrite) / 1000) * m.creditsPer1kCache;
    // Turn the reservation into the real cost; at 80% and 100% the admins hear about it once.
    const total = await this.meter.settle(req.ctx.tenantId, (cacheHit ? 0 : credits) - held);
    const limit = this.monthly.get(req.ctx.tenantId)?.limit ?? null;
    if (total !== null && limit !== null) void this.tellAdmins(req.ctx.tenantId, limit, total);
    if (!cacheHit) {
      await this.usage.record({
        tenantId: req.ctx.tenantId,
        kind: 'ai_tokens',
        quantity: res.usage.input + res.usage.output,
        memberId: req.ctx.memberId,
        subjects: req.subjects,
        credits,
        meta: { model: m.id, purpose: req.purpose, input: res.usage.input, output: res.usage.output, cacheRead: res.usage.cacheRead, cacheWrite: res.usage.cacheWrite },
      });
      if (res.usage.cacheRead || res.usage.cacheWrite) {
        await this.usage.record({ tenantId: req.ctx.tenantId, kind: 'ai_cache_tokens', quantity: res.usage.cacheRead + res.usage.cacheWrite, memberId: req.ctx.memberId, credits: 0, meta: { model: m.id } });
      }
    }
    const logged = await this.dbs.withTenantTx(req.ctx, (tx) =>
      row<{ id: string }>(
        tx,
        sql`insert into ai_call_log (tenant_id, member_id, actor, provider, model, template, template_version, prompt, response, input_tokens, output_tokens, cache_tokens, credits, cache_hit, redactions)
            values (${req.ctx.tenantId}, ${req.ctx.memberId}, ${JSON.stringify(req.ctx.actor)}::jsonb, ${m.provider}, ${m.id}, ${p.template?.name ?? null}, ${p.template?.version ?? null},
                    ${JSON.stringify({ system: p.llmReq.system, messages: p.llmReq.messages, purpose: req.purpose })}::jsonb, ${res.text}, ${res.usage.input}, ${res.usage.output},
                    ${res.usage.cacheRead + res.usage.cacheWrite}, ${cacheHit ? 0 : credits}, ${cacheHit}, ${p.redactor.count()}) returning id`,
      ),
    );
    return { model: m.id, provider: m.provider, credits: cacheHit ? 0 : credits, redactions: p.redactor.count(), callLogId: logged?.id };
  }

  // ---- retention -----------------------------------------------------------------------------------------------

  /** Deletes prompt/response audit older than the tenant's retention. Call from a daily cron per tenant. */
  async purgeCallLogs(ctx: RequestContext): Promise<number> {
    const s = await this.getSettings(ctx.tenantId);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from ai_call_log where created_at < now() - make_interval(days => ${s.auditRetentionDays})`);
      await tx.execute(sql`delete from ai_cache where created_at < now() - interval '7 days'`);
      return r.rowCount ?? 0;
    });
  }

  async listCallLogs(ctx: RequestContext, limit = 50) {
    return this.dbs.withTenantTx(ctx, (tx) => rows(tx, sql`select * from ai_call_log order by created_at desc limit ${limit}`));
  }
}

function pgArr(a: string[] | null): string | null {
  return a === null ? null : `{${a.map((x) => `"${x.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
}

function toSettings(r: Record<string, unknown>): AiSettings {
  return {
    enabledModels: (r.enabled_models as string[] | null) ?? null,
    allowedProviders: (r.allowed_providers as string[] | null) ?? null,
    allowedRegions: (r.allowed_regions as string[] | null) ?? null,
    redactionEnabled: r.redaction_enabled as boolean,
    sensitiveFields: (r.sensitive_fields as string[]) ?? [],
    cacheEnabled: r.cache_enabled as boolean,
    auditRetentionDays: r.audit_retention_days as number,
    mcpClientEnabled: r.mcp_client_enabled as boolean,
    defaultSmartModel: (r.default_smart_model as string | null) ?? null,
    defaultFastModel: (r.default_fast_model as string | null) ?? null,
    monthlyCreditLimit: r.monthly_credit_limit == null ? null : Number(r.monthly_credit_limit),
    fallbackEnabled: r.fallback_enabled === true,
    providerKeys: Object.fromEntries(Object.entries((r.provider_keys as KeyBlob | null) ?? {}).map(([k, v]) => [k, { last4: v.last4, ...(v.baseUrl ? { baseUrl: v.baseUrl } : {}), ...(v.model ? { model: v.model } : {}) }])),
  };
}

/**
 * Whether chat can answer at all: a real provider key is configured and allowed by the workspace policy.
 * Outside production the built-in mock provider also counts, so local setups keep working without keys.
 */
export function isAiConfigured(settings: AiSettings, env: NodeJS.ProcessEnv = effectiveEnv(settings)): boolean {
  const models = eligibleModels(settings, MODEL_CATALOGUE, env);
  if (models.some((m) => m.provider !== 'mock')) return true;
  return env.NODE_ENV !== 'production' && models.length > 0;
}
