import { CatalogueModel, ModelTier } from './types';

/** Built-in model catalogue. Costs are credits per 1k tokens (tenant price per credit converts to NGN). */
export const MODEL_CATALOGUE: CatalogueModel[] = [
  { id: 'claude-sonnet-5-5', provider: 'anthropic', region: 'us', tier: 'smart', contextWindow: 200_000, creditsPer1kInput: 0.6, creditsPer1kOutput: 3, creditsPer1kCache: 0.06, label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', provider: 'anthropic', region: 'us', tier: 'fast', contextWindow: 200_000, creditsPer1kInput: 0.2, creditsPer1kOutput: 1, creditsPer1kCache: 0.02, label: 'Claude Haiku 5.5' },
  { id: 'gpt-4.1', provider: 'openai', region: 'us', tier: 'smart', contextWindow: 1_000_000, creditsPer1kInput: 0.4, creditsPer1kOutput: 1.6, creditsPer1kCache: 0.1, label: 'GPT-4.1' },
  { id: 'gpt-4.1-mini', provider: 'openai', region: 'us', tier: 'fast', contextWindow: 1_000_000, creditsPer1kInput: 0.08, creditsPer1kOutput: 0.32, creditsPer1kCache: 0.02, label: 'GPT-4.1 mini' },
  { id: 'gemini-2.5-pro', provider: 'google', region: 'global', tier: 'smart', contextWindow: 1_000_000, creditsPer1kInput: 0.25, creditsPer1kOutput: 2, creditsPer1kCache: 0.06, label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', provider: 'google', region: 'global', tier: 'fast', contextWindow: 1_000_000, creditsPer1kInput: 0.06, creditsPer1kOutput: 0.5, creditsPer1kCache: 0.015, label: 'Gemini 2.5 Flash' },
  { id: 'compat-smart', provider: 'openai-compatible', region: 'local', tier: 'smart', contextWindow: 128_000, creditsPer1kInput: 0.1, creditsPer1kOutput: 0.4, creditsPer1kCache: 0.05, label: 'OpenAI-compatible (smart)' },
  { id: 'compat-fast', provider: 'openai-compatible', region: 'local', tier: 'fast', contextWindow: 128_000, creditsPer1kInput: 0.03, creditsPer1kOutput: 0.1, creditsPer1kCache: 0.01, label: 'OpenAI-compatible (fast)' },
  { id: 'mock-smart', provider: 'mock', region: 'local', tier: 'smart', contextWindow: 100_000, creditsPer1kInput: 1, creditsPer1kOutput: 2, creditsPer1kCache: 0.1, label: 'Mock (smart)' },
  { id: 'mock-fast', provider: 'mock', region: 'local', tier: 'fast', contextWindow: 100_000, creditsPer1kInput: 0.5, creditsPer1kOutput: 1, creditsPer1kCache: 0.05, label: 'Mock (fast)' },
];

export type ProviderAvailability = Record<CatalogueModel['provider'], boolean>;

/** Which providers have credentials configured. The mock provider is always available. */
export function providerAvailability(env: NodeJS.ProcessEnv = process.env): ProviderAvailability {
  return {
    anthropic: !!env.ANTHROPIC_API_KEY,
    openai: !!env.OPENAI_API_KEY,
    google: !!env.GOOGLE_GENERATIVE_AI_API_KEY,
    'openai-compatible': !!(env.OPENAI_COMPATIBLE_BASE_URL && env.OPENAI_COMPATIBLE_API_KEY),
    mock: true,
  };
}

const PREFERENCE: CatalogueModel['provider'][] = ['anthropic', 'openai', 'google', 'openai-compatible', 'mock'];

/** Config override first (`AI_MODEL_SMART` / `AI_MODEL_FAST`), then the most preferred available provider. */
export function defaultModel(tier: ModelTier, candidates: CatalogueModel[], env: NodeJS.ProcessEnv = process.env): CatalogueModel | undefined {
  const forced = tier === 'smart' ? env.AI_MODEL_SMART : env.AI_MODEL_FAST;
  if (forced) {
    const f = candidates.find((m) => m.id === forced);
    if (f) return f;
  }
  const avail = providerAvailability(env);
  for (const p of PREFERENCE) {
    if (!avail[p]) continue;
    const m = candidates.find((c) => c.provider === p && c.tier === tier);
    if (m) return m;
  }
  return undefined;
}
