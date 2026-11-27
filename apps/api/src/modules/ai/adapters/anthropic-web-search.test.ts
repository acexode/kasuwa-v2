import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { PermissionFlag } from '@kasuwa/shared';
import type { RequestContext } from '../../../core/request-context/request-context';
import { webSearchFromEnv } from '../ai.module';
import { ToolRegistry } from '../tools/registry';
import { registerBuiltinTools } from '../tools/builtin';
import { AnthropicWebSearch, WebSearchFailed, WebSearchNotConfigured, type WebSearchClient } from './anthropic-web-search';

const ctx = { tenantId: 't1', memberId: 'm1', userId: 'u1', permissionFlags: new Set(['AI', PermissionFlag.HTTP_REQUEST_TOOL]) } as unknown as RequestContext;

function fake(res: unknown | (() => never)) {
  const create = vi.fn(async (_p: unknown) => {
    if (typeof res === 'function') (res as () => never)();
    return res;
  });
  return { create, client: { beta: { messages: { create } } } as unknown as WebSearchClient };
}

const result = (n: number) => ({ type: 'web_search_result', url: `https://e.com/${n}`, title: `T${n}`, page_age: null, encrypted_content: 'x' });
const message = (content: unknown[], extra: Record<string, unknown> = {}) => ({ content, stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1 } }, ...extra });

describe('AnthropicWebSearch', () => {
  it('maps results, uses citation snippets, falls back to the summary, dedupes', async () => {
    const f = fake(message([
      { type: 'server_tool_use', id: 's', name: 'web_search', input: {} },
      { type: 'web_search_tool_result', tool_use_id: 's', content: [result(1), result(2), result(1)] },
      { type: 'text', text: 'Summary text.', citations: [{ type: 'web_search_result_location', url: 'https://e.com/1', title: 'T1', cited_text: 'quoted' }] },
    ]));
    const hits = await new AnthropicWebSearch({ client: f.client }).search('q', 5);
    expect(hits).toEqual([
      { title: 'T1', url: 'https://e.com/1', snippet: 'quoted' },
      { title: 'T2', url: 'https://e.com/2', snippet: 'Summary text.' },
    ]);
    const p = f.create.mock.calls[0]![0] as Record<string, unknown>;
    expect(p.model).toBe('claude-opus-5-5');
    expect(p.output_config).toEqual({ effort: 'low' });
    expect(p.thinking).toBeUndefined();
    expect(p.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect((p.tools as Array<{ type: string }>).map((t) => t.type)).toEqual(['web_search_20260209']);
  });

  it('caps at limit', async () => {
    const f = fake(message([{ type: 'web_search_tool_result', tool_use_id: 's', content: [1, 2, 3, 4].map(result) }]));
    expect(await new AnthropicWebSearch({ client: f.client }).search('q', 2)).toHaveLength(2);
  });

  it('treats the error-object result as no results', async () => {
    const f = fake(message([{ type: 'web_search_tool_result', tool_use_id: 's', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } }]));
    expect(await new AnthropicWebSearch({ client: f.client }).search('q', 5)).toEqual([]);
  });

  it('treats a refusal as no results', async () => {
    const f = fake(message([{ type: 'web_search_tool_result', tool_use_id: 's', content: [result(1)] }], { stop_reason: 'refusal' }));
    expect(await new AnthropicWebSearch({ client: f.client }).search('q', 5)).toEqual([]);
  });

  it('throws not-configured without a client', async () => {
    await expect(new AnthropicWebSearch({}).search('q', 5)).rejects.toBeInstanceOf(WebSearchNotConfigured);
  });

  it('maps typed SDK errors', async () => {
    const rl = fake(() => { throw new Anthropic.RateLimitError(429, undefined, 'slow', new Headers()); });
    await expect(new AnthropicWebSearch({ client: rl.client }).search('q', 5)).rejects.toBeInstanceOf(WebSearchFailed);
    const au = fake(() => { throw new Anthropic.AuthenticationError(401, undefined, 'bad', new Headers()); });
    await expect(new AnthropicWebSearch({ client: au.client }).search('q', 5)).rejects.toBeInstanceOf(WebSearchNotConfigured);
  });

  it('meters usage per tenant call', async () => {
    const onUsage = vi.fn(async () => undefined);
    const f = fake(message([]));
    await new AnthropicWebSearch({ client: f.client, onUsage }).search('q', 5, ctx);
    expect(onUsage).toHaveBeenCalledWith(ctx, { searches: 1, inputTokens: 10, outputTokens: 5, model: 'claude-opus-5-5' });
  });

  it('applies the domain allow-list, ignoring the block-list when both are set', async () => {
    const f = fake(message([]));
    await new AnthropicWebSearch({ client: f.client, allowedDomains: ['a.com'], blockedDomains: ['b.com'] }).search('q', 5);
    const tool = (f.create.mock.calls[0]![0] as { tools: Array<Record<string, unknown>> }).tools[0]!;
    expect(tool.allowed_domains).toEqual(['a.com']);
    expect(tool.blocked_domains).toBeUndefined();
  });
});

describe('webSearchFromEnv', () => {
  it('stays unbound without a key and binds with one', () => {
    expect(webSearchFromEnv(undefined, {})).toBeUndefined();
    expect(webSearchFromEnv(undefined, { ANTHROPIC_API_KEY: 'k' })).toBeInstanceOf(AnthropicWebSearch);
  });
});

describe('web_search tool', () => {
  const build = (webSearch?: AnthropicWebSearch) => {
    const reg = new ToolRegistry();
    registerBuiltinTools(reg, { records: {} as never, permissions: {} as never, gateway: {} as never, webSearch });
    return reg;
  };

  it('runs through the port and passes the tenant context', async () => {
    const f = fake(message([{ type: 'web_search_tool_result', tool_use_id: 's', content: [result(1)] }]));
    const out = await build(new AnthropicWebSearch({ client: f.client })).run('web_search', { query: 'x' }, { ctx });
    expect(out).toMatchObject({ status: 'ok', result: { results: [{ url: 'https://e.com/1' }] } });
  });

  it('degrades gracefully when unbound', async () => {
    expect(await build().run('web_search', { query: 'x' }, { ctx })).toMatchObject({ status: 'ok', result: { results: [], note: expect.stringContaining('No web search') } });
  });

  it('is hidden and refused when the tenant switches it off', async () => {
    const reg = build(new AnthropicWebSearch({}));
    reg.setDisabledLoader(async () => ['web_search']);
    await reg.refreshDisabled('t1', true);
    expect(reg.visible(ctx).map((t) => t.name)).not.toContain('web_search');
    expect(await reg.run('web_search', { query: 'x' }, { ctx })).toMatchObject({ status: 'error' });
  });
});
