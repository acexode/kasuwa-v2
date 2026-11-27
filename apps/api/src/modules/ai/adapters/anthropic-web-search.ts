import Anthropic from '@anthropic-ai/sdk';
import type { RequestContext } from '../../../core/request-context/request-context';
import type { WebSearchPort } from '../ports';

export type WebSearchHit = { title: string; url: string; snippet: string };

/** Thrown when no Anthropic key is configured, so the assistant can say so instead of failing opaquely. */
export class WebSearchNotConfigured extends Error {
  constructor() {
    super('Web search is not configured');
  }
}

export class WebSearchFailed extends Error {}

/** The slice of the SDK client this adapter uses; tests pass a fake. */
export type WebSearchClient = Pick<Anthropic, 'beta'>;

export type WebSearchUsage = (ctx: RequestContext, e: { searches: number; inputTokens: number; outputTokens: number; model: string }) => Promise<void>;

export type WebSearchOptions = {
  client?: WebSearchClient;
  model?: string;
  maxUses?: number;
  allowedDomains?: string[];
  blockedDomains?: string[];
  onUsage?: WebSearchUsage;
};

export const DEFAULT_WEB_SEARCH_MODEL = 'claude-opus-5-5';

/**
 * Web search through Claude's server-side search tool. The model runs the searches; we read the structured
 * result blocks (urls, titles) and take snippets from its citations, falling back to its text summary.
 */
export class AnthropicWebSearch implements WebSearchPort {
  private readonly model: string;

  constructor(private readonly opts: WebSearchOptions) {
    this.model = opts.model ?? DEFAULT_WEB_SEARCH_MODEL;
  }

  async search(query: string, limit: number, ctx?: RequestContext): Promise<WebSearchHit[]> {
    const client = this.opts.client;
    if (!client) throw new WebSearchNotConfigured();
    const cap = Math.max(1, Math.min(limit, 10));

    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create({
        model: this.model,
        max_tokens: 2048,
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        tools: [{
          type: 'web_search_20260209',
          name: 'web_search',
          max_uses: 3,
          ...(this.opts.allowedDomains?.length ? { allowed_domains: this.opts.allowedDomains } : {}),
          ...(!this.opts.allowedDomains?.length && this.opts.blockedDomains?.length ? { blocked_domains: this.opts.blockedDomains } : {}),
        }],
        messages: [{ role: 'user', content: `Search the web for: ${query}\nReply with a one-paragraph summary of what the top sources say.` }],
      });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) throw new WebSearchFailed('Web search is rate limited, try again shortly');
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new WebSearchNotConfigured();
      if (e instanceof Anthropic.APIError) throw new WebSearchFailed(`Web search failed (${e.status ?? 'network'})`);
      throw e;
    }

    const hits = this.toHits(response, cap);
    await this.opts.onUsage?.(ctx as RequestContext, {
      searches: response.usage?.server_tool_use?.web_search_requests ?? 0,
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
      model: this.model,
    }).catch(() => undefined);
    return hits;
  }

  private toHits(response: Anthropic.Beta.BetaMessage, cap: number): WebSearchHit[] {
    // A refusal means no usable answer; treat it as no results.
    if (response.stop_reason === 'refusal') return [];

    const found: Array<{ title: string; url: string }> = [];
    const snippets = new Map<string, string>();
    let summary = '';
    for (const block of response.content) {
      if (block.type === 'web_search_tool_result') {
        // Errors arrive as a single object with HTTP 200, not as an array.
        if (!Array.isArray(block.content)) continue;
        for (const r of block.content) found.push({ title: r.title, url: r.url });
      } else if (block.type === 'text') {
        summary += block.text;
        for (const c of block.citations ?? []) {
          if (c.type === 'web_search_result_location' && c.cited_text && !snippets.has(c.url)) snippets.set(c.url, c.cited_text);
        }
      }
    }
    const fallback = summary.trim().slice(0, 300);
    const seen = new Set<string>();
    const out: WebSearchHit[] = [];
    for (const f of found) {
      if (seen.has(f.url)) continue;
      seen.add(f.url);
      out.push({ title: f.title, url: f.url, snippet: snippets.get(f.url) ?? fallback });
      if (out.length >= cap) break;
    }
    return out;
  }
}
