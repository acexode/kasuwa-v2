import { providerAvailability } from '../llm/catalogue';

/** True when a real model provider has credentials. The offline mock is always on, so it does not count as "AI is set up". */
export function aiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Object.entries(providerAvailability(env)).some(([id, on]) => id !== 'mock' && on);
}
