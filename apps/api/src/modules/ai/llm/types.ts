export type LlmToolSpec = { name: string; description: string; /** JSON schema of the arguments */ parameters: Record<string, unknown> };
export type LlmToolCall = { id: string; name: string; args: Record<string, unknown> };

export type LlmMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; toolName: string; content: string };

export type LlmRequest = {
  model: string;
  system?: string;
  messages: LlmMessage[];
  tools?: LlmToolSpec[];
  /** JSON schema the answer must follow (structured output). */
  responseSchema?: Record<string, unknown>;
  maxTokens?: number;
  signal?: AbortSignal;
};

export type LlmUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type LlmResponse = {
  text: string;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  finish: 'stop' | 'tool_calls' | 'length' | 'error';
};

export type LlmStreamEvent = { type: 'text'; delta: string } | { type: 'done'; response: LlmResponse };

export type LlmProvider = {
  id: string;
  generate(req: LlmRequest): Promise<LlmResponse>;
  stream(req: LlmRequest): AsyncIterable<LlmStreamEvent>;
};

export type ModelTier = 'fast' | 'smart';

export type CatalogueModel = {
  id: string;
  provider: 'anthropic' | 'openai' | 'google' | 'openai-compatible' | 'mock';
  /** Where the provider processes data. Tenants can restrict by region (NDPA cross-border rules). */
  region: 'us' | 'eu' | 'global' | 'local';
  tier: ModelTier;
  contextWindow: number;
  creditsPer1kInput: number;
  creditsPer1kOutput: number;
  creditsPer1kCache: number;
  label: string;
};
