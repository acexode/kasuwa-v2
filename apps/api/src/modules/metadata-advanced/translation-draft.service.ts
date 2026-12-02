import { Injectable } from '@nestjs/common';
import { conflict } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { aiConfigured } from '../ai/gateway/configured';
import { AiGateway } from '../ai/gateway/gateway.service';

export type DraftItem = { id: string; text: string };

const SYSTEM = [
  'You translate short user-interface labels of a CRM (object, field and option names).',
  'Input is a JSON object mapping an id to an English label. Reply with ONLY a JSON object with the same ids mapping to the translated label.',
  'Keep labels short, keep capitalisation style, keep proper nouns, acronyms and placeholders such as {name} unchanged. Never add explanations.',
].join(' ');

/** Reads the model's JSON reply: only ids that were asked for, only non-empty strings, trimmed and capped. */
export function parseDrafts(text: string, items: DraftItem[]): Record<string, string> {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return {};
  let j: unknown;
  try { j = JSON.parse(m[0]); } catch { return {}; }
  if (!j || typeof j !== 'object') return {};
  const out: Record<string, string> = {};
  for (const it of items) {
    const v = (j as Record<string, unknown>)[it.id];
    if (typeof v === 'string' && v.trim()) out[it.id] = v.trim().slice(0, 200);
  }
  return out;
}

/** "Draft missing with AI": proposes translations for labels. Nothing is saved; the admin reviews and saves. Goes through the AI gateway, so the monthly limit applies. */
@Injectable()
export class TranslationDraftService {
  constructor(private readonly gateway: AiGateway) {}

  async draft(ctx: RequestContext, locale: string, items: DraftItem[]): Promise<Record<string, string>> {
    if (!aiConfigured()) throw conflict('AI is not set up for this workspace');
    const res = await this.gateway.complete({
      ctx, purpose: 'translations.draft', tier: 'fast', system: `${SYSTEM}\nTarget language code: ${locale}.`,
      messages: [{ role: 'user', content: JSON.stringify(Object.fromEntries(items.map((i) => [i.id, i.text]))) }],
      maxTokens: Math.min(4000, 200 + items.length * 40),
    });
    const out = res.provider === 'mock' ? {} : parseDrafts(res.text, items);
    if (!Object.keys(out).length) throw conflict('The AI could not draft these labels. Try again, or translate by hand.');
    return out;
  }
}
