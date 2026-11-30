import { Inject, Injectable, Optional } from '@nestjs/common';
import { z } from 'zod';
import type { RequestContext } from '../../core/request-context/request-context';
import { notFound } from '../../core/http/problem';
import { AgentService } from './agents/agent.service';
import { AiGateway } from './gateway/gateway.service';
import { maskSensitiveFields } from './gateway/redact';
import { PERMISSION_PORT, PermissionPort, RECORD_GATEWAY, RecordGateway } from './ports';

export type Sentiment = 'positive' | 'neutral' | 'negative';
export type SentimentResult = { items: { at: string; kind: string; label: Sentiment }[]; note: string | null; model: string; credits: number };

/** Pure: reads the model's JSON answer. Anything that is not exactly one valid label per interaction is rejected, never patched up. */
export function parseSentiment(text: string, count: number): { labels: Sentiment[]; note: string | null } | null {
  const body = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let v: unknown;
  try { v = JSON.parse(body); } catch { return null; }
  const o = v as { labels?: unknown; note?: unknown };
  if (!o || !Array.isArray(o.labels) || o.labels.length !== count) return null;
  const labels = o.labels.map((l) => String(l).toLowerCase());
  if (!labels.every((l): l is Sentiment => l === 'positive' || l === 'neutral' || l === 'negative')) return null;
  return { labels: labels as Sentiment[], note: typeof o.note === 'string' && o.note.trim() ? o.note.trim().slice(0, 400) : null };
}

/**
 * Single-shot AI helpers used by the UI ("Summarise" on a record header, reply drafting) and by workflow
 * actions. All of them respect the caller's permissions and answer in the caller's locale.
 */
@Injectable()
export class AiAssistService {
  constructor(
    private readonly gateway: AiGateway,
    @Inject(RECORD_GATEWAY) private readonly records: RecordGateway,
    private readonly agents: AgentService,
    @Optional() @Inject(PERMISSION_PORT) private readonly permissions?: PermissionPort,
  ) {}

  private async context(ctx: RequestContext, object: string, id: string) {
    await this.permissions?.assertObject(ctx, object, 'read');
    const rec = await this.records.get(ctx, object, id);
    if (!rec) throw new Error(`${object} ${id} not found`);
    const [objects, settings, timeline] = await Promise.all([this.records.listObjects(ctx), this.gateway.getSettings(ctx.tenantId), this.records.timeline(ctx, object, id)]);
    const sensitive = [...settings.sensitiveFields, ...(objects.find((o) => o.apiName === object)?.fields.filter((f) => f.sensitive).map((f) => f.apiName) ?? [])];
    return JSON.stringify({ record: maskSensitiveFields(rec, sensitive), timeline: timeline.slice(0, 40) });
  }

  async summariseRecord(ctx: RequestContext, object: string, id: string) {
    const context = await this.context(ctx, object, id);
    const r = await this.gateway.complete({ ctx, purpose: 'record_summary', tier: 'fast', prompt: { template: 'record.summary', vars: { object, context } } });
    return { summary: r.text, model: r.model, credits: r.credits };
  }

  /** Mood of the customer in the last interactions on a record (at most 8, oldest first). Empty when there is nothing to rate or the model answers off-format. */
  async sentimentForRecord(ctx: RequestContext, object: string, id: string): Promise<SentimentResult> {
    await this.permissions?.assertObject(ctx, object, 'read');
    const rec = await this.records.get(ctx, object, id).catch(() => null);
    if (!rec) throw notFound('Record not found');
    const recent = (await this.records.timeline(ctx, object, id)).filter((t) => t.text.trim().length > 0).slice(0, 8).reverse();
    if (!recent.length) return { items: [], note: null, model: '', credits: 0 };
    const masked = recent.map((t, i) => `${i + 1}. [${t.kind}] ${t.text.slice(0, 600)}`).join('\n');
    const r = await this.gateway.complete({ ctx, purpose: 'record_sentiment', tier: 'fast', prompt: { template: 'record.sentiment', vars: { context: masked } } });
    const parsed = parseSentiment(r.text, recent.length);
    return { items: parsed ? recent.map((t, i) => ({ at: t.at, kind: t.kind, label: parsed.labels[i]! })) : [], note: parsed?.note ?? null, model: r.model, credits: r.credits };
  }

  async draftReply(ctx: RequestContext, input: { message: string; tone?: 'friendly' | 'formal' | 'concise'; target?: { object: string; id: string } }) {
    const context = input.target ? await this.context(ctx, input.target.object, input.target.id) : '';
    const r = await this.gateway.complete({ ctx, purpose: 'reply_draft', tier: 'smart', prompt: { template: 'reply.draft', vars: { tone: input.tone ?? 'friendly', message: input.message, context, userName: ctx.userName ?? '' } } });
    return { draft: r.text, model: r.model, credits: r.credits };
  }

  /** Picks exactly one of `options` for `text`. Falls back to the first option if the model answers off-list. */
  async classify(ctx: RequestContext, input: { text: string; options: string[]; tier?: 'fast' | 'smart' }) {
    const r = await this.gateway.complete({ ctx, purpose: 'classify', tier: input.tier ?? 'fast', prompt: { template: 'classify', vars: { options: input.options.join('|'), text: input.text } } });
    const answer = r.text.trim();
    const label = input.options.find((o) => o.toLowerCase() === answer.toLowerCase()) ?? input.options.find((o) => answer.toLowerCase().includes(o.toLowerCase())) ?? input.options[0];
    return { label, raw: answer, model: r.model, credits: r.credits };
  }

  // ---- workflow actions (S5 registers these in its action registry) -------------------------------------------

  /** Descriptors S5 can register as workflow actions `ai.agent` and `ai.classify`. */
  readonly actions = {
    'ai.agent': {
      label: 'Run AI agent',
      config: z.object({ agentId: z.string().uuid(), input: z.unknown().optional() }),
      run: async (ctx: RequestContext, config: { agentId: string; input?: unknown }) => {
        const r = await this.agents.run(ctx.tenantId, config.agentId, config.input ?? null, { kind: 'manual' });
        return { runId: r.runId, status: r.status, output: r.output ?? null, error: r.error ?? null };
      },
    },
    'ai.classify': {
      label: 'AI classify',
      config: z.object({ text: z.string(), options: z.array(z.string()).min(2), tier: z.enum(['fast', 'smart']).optional() }),
      run: async (ctx: RequestContext, config: { text: string; options: string[]; tier?: 'fast' | 'smart' }) => this.classify(ctx, config),
    },
  };
}
