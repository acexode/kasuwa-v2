import { LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStreamEvent, LlmToolCall } from './types';

/**
 * Deterministic offline provider. Behaviour is driven by the last user message:
 *   `[[tool:NAME {"json":"args"}]]`  emit a tool call (several directives emit several calls)
 *   a `tool` message last            answer "Done. Tool results: ..." (no further calls)
 *   a response schema                answer with a JSON document built from the schema
 *   `[[classify]]` + `options: a|b`  pick the first option that appears in the text, else the first option
 *   anything else                    "MOCK: " + first 200 chars of the user text
 * Token counts are chars / 4, so usage and credits are predictable in tests.
 */
export class MockProvider implements LlmProvider {
  readonly id = 'mock';

  async generate(req: LlmRequest): Promise<LlmResponse> {
    return this.build(req);
  }

  async *stream(req: LlmRequest): AsyncIterable<LlmStreamEvent> {
    const res = this.build(req);
    const words = res.text.split(/(\s+)/).filter(Boolean);
    for (const w of words) yield { type: 'text', delta: w };
    yield { type: 'done', response: res };
  }

  private build(req: LlmRequest): LlmResponse {
    const last = req.messages[req.messages.length - 1];
    const inputChars = (req.system?.length ?? 0) + req.messages.reduce((n, m) => n + m.content.length, 0);
    let text: string;
    let toolCalls: LlmToolCall[] = [];

    if (last?.role === 'tool') {
      const results = collectToolResults(req.messages);
      text = `Done. Tool results: ${results.join(' | ').slice(0, 400)}`;
    } else {
      const userText = lastUserText(req.messages);
      toolCalls = parseDirectives(userText, req);
      if (toolCalls.length) text = '';
      else if (req.responseSchema) text = JSON.stringify(fromSchema(req.responseSchema));
      else if (userText.includes('[[classify]]')) text = classify(userText);
      else if (req.system?.includes('[[title]]')) text = userText.replace(/^.*starts with:\s*/s, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ');
      else text = `MOCK: ${userText.slice(0, 200)}`;
    }
    const outputChars = text.length + toolCalls.reduce((n, c) => n + JSON.stringify(c.args).length, 0);
    return {
      text,
      toolCalls,
      usage: { input: Math.ceil(inputChars / 4), output: Math.ceil(outputChars / 4), cacheRead: 0, cacheWrite: 0 },
      finish: toolCalls.length ? 'tool_calls' : 'stop',
    };
  }
}

function lastUserText(messages: LlmMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === 'user') return m.content;
  }
  return '';
}

function collectToolResults(messages: LlmMessage[]): string[] {
  const out: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== 'tool') break;
    out.unshift(m.content);
  }
  return out;
}

let callSeq = 0;
function parseDirectives(text: string, req: LlmRequest): LlmToolCall[] {
  const calls: LlmToolCall[] = [];
  const re = /\[\[tool:([a-zA-Z0-9_.-]+)\s*(\{.*?\})?\]\]/gs;
  for (const m of text.matchAll(re)) {
    // Only call tools the caller actually offered; a real model could not call anything else.
    const name = m[1] ?? '';
    if (req.tools && !req.tools.some((t) => t.name === name)) continue;
    let args: Record<string, unknown>;
    try {
      args = m[2] ? (JSON.parse(m[2]) as Record<string, unknown>) : {};
    } catch {
      args = {};
    }
    calls.push({ id: `mock_call_${++callSeq}`, name, args });
  }
  return calls;
}

function classify(text: string): string {
  const m = /options:\s*([^\n]+)/i.exec(text);
  const options = (m?.[1] ?? '').split('|').map((s) => s.trim()).filter(Boolean);
  const body = text.replace(/options:[^\n]+/i, '').toLowerCase();
  return options.find((o) => body.includes(o.toLowerCase())) ?? options[0] ?? 'unknown';
}

/** Builds a minimal valid value for a JSON schema. */
export function fromSchema(schema: Record<string, unknown>): unknown {
  const s = schema as { type?: string | string[]; properties?: Record<string, Record<string, unknown>>; enum?: unknown[]; items?: Record<string, unknown>; required?: string[]; default?: unknown };
  if (s.enum?.length) return s.enum[0];
  if (s.default !== undefined) return s.default;
  const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type;
  switch (type) {
    case 'object': {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(s.properties ?? {})) o[k] = fromSchema(v);
      return o;
    }
    case 'array':
      return [];
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return true;
    default:
      return 'mock';
  }
}
