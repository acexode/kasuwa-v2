import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText, jsonSchema, streamText, tool } from 'ai';
import { CatalogueModel, LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStreamEvent, LlmToolCall } from './types';

/* The AI SDK's generics are deep; this adapter is the only place that touches them, so message and tool
   shapes are built as plain objects and cast once. */
type SdkModel = Parameters<typeof generateText>[0]['model'];
type SdkMessages = NonNullable<Parameters<typeof generateText>[0]['messages']>;

export function sdkModelFor(provider: CatalogueModel['provider'], modelId: string, env: NodeJS.ProcessEnv = process.env): SdkModel {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(modelId) as unknown as SdkModel;
    case 'openai':
      return createOpenAI({ apiKey: env.OPENAI_API_KEY })(modelId) as unknown as SdkModel;
    case 'google':
      return createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(modelId) as unknown as SdkModel;
    case 'openai-compatible':
      return createOpenAICompatible({ name: 'compat', baseURL: env.OPENAI_COMPATIBLE_BASE_URL ?? '', apiKey: env.OPENAI_COMPATIBLE_API_KEY })(env.OPENAI_COMPATIBLE_MODEL ?? modelId) as unknown as SdkModel;
    default:
      throw new Error(`No AI SDK adapter for provider ${provider}`);
  }
}

function toSdkMessages(messages: LlmMessage[]): SdkMessages {
  const out: unknown[] = [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const content: unknown[] = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls ?? []) content.push({ type: 'tool-call', toolCallId: c.id, toolName: c.name, input: c.args });
      out.push({ role: 'assistant', content });
    } else if (m.role === 'tool') {
      out.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId: m.toolCallId, toolName: m.toolName, output: { type: 'text', value: m.content } }] });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return out as SdkMessages;
}

function toSdkTools(req: LlmRequest): Record<string, unknown> | undefined {
  if (!req.tools?.length) return undefined;
  // No `execute`: the Kasuwa tool loop runs tools itself so it can enforce permissions and pause for approval.
  return Object.fromEntries(req.tools.map((t) => [t.name, tool({ description: t.description, inputSchema: jsonSchema(t.parameters as never) } as never)]));
}

type SdkUsage = { inputTokens?: number; outputTokens?: number; inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number } };
const usageOf = (u: SdkUsage | undefined) => ({
  input: u?.inputTokens ?? 0,
  output: u?.outputTokens ?? 0,
  cacheRead: u?.inputTokenDetails?.cacheReadTokens ?? 0,
  cacheWrite: u?.inputTokenDetails?.cacheWriteTokens ?? 0,
});

/** A provider backed by the Vercel AI SDK. One instance per catalogue provider. */
export class AiSdkProvider implements LlmProvider {
  constructor(
    readonly id: CatalogueModel['provider'],
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  private options(req: LlmRequest) {
    const system = [req.system, req.responseSchema ? `Reply with JSON only, matching this JSON schema: ${JSON.stringify(req.responseSchema)}` : undefined].filter(Boolean).join('\n\n');
    return {
      model: sdkModelFor(this.id, req.model, this.env),
      system: system || undefined,
      messages: toSdkMessages(req.messages),
      tools: toSdkTools(req),
      maxOutputTokens: req.maxTokens,
      abortSignal: req.signal,
    } as unknown as Parameters<typeof generateText>[0];
  }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    const r = (await generateText(this.options(req))) as unknown as { text: string; toolCalls?: Array<{ toolCallId: string; toolName: string; input: unknown }>; usage?: SdkUsage; finishReason?: string };
    const toolCalls: LlmToolCall[] = (r.toolCalls ?? []).map((c) => ({ id: c.toolCallId, name: c.toolName, args: (c.input ?? {}) as Record<string, unknown> }));
    return { text: r.text ?? '', toolCalls, usage: usageOf(r.usage), finish: toolCalls.length ? 'tool_calls' : r.finishReason === 'length' ? 'length' : 'stop' };
  }

  async *stream(req: LlmRequest): AsyncIterable<LlmStreamEvent> {
    const r = streamText(this.options(req) as unknown as Parameters<typeof streamText>[0]);
    let text = '';
    for await (const delta of r.textStream) {
      text += delta;
      yield { type: 'text', delta };
    }
    const calls = (await r.toolCalls) as unknown as Array<{ toolCallId: string; toolName: string; input: unknown }>;
    const toolCalls: LlmToolCall[] = calls.map((c) => ({ id: c.toolCallId, name: c.toolName, args: (c.input ?? {}) as Record<string, unknown> }));
    const usage = (await r.usage) as unknown as SdkUsage;
    yield { type: 'done', response: { text, toolCalls, usage: usageOf(usage), finish: toolCalls.length ? 'tool_calls' : 'stop' } };
  }
}
